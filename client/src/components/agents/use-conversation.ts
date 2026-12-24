"use client"

import * as React from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { useRealtime } from "inngest/react"
import posthog from "posthog-js"

import { errorInfo } from "@/lib/api/errors"
import type { ApprovalOutput, ChatMessage, ReplySnapshot } from "@/lib/api/types"
import { useSessionStore } from "@/stores/session-store"
import { useTRPC } from "@/trpc/client"

/** While a reply is being written, the saved one is read this often: often when live updates aren't flowing (connecting, dropped, hidden tab), now and then as a safety net when they are. */
const POLL_MS = { offline: 2_500, live: 8_000 }
const TEMP = "temp-"
/** A followed conversation (others write in it on their own) is read this often. */
const FOLLOW_MS = { offline: 3_000, live: 5_000 }

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone
  } catch {
    return undefined
  }
}

const statusOf = (m: ChatMessage) => m.metadata?.status ?? "done"
const size = (m: ChatMessage) => JSON.stringify(m.parts).length

type Part = ChatMessage["parts"][number]
const approvalOf = (p: Part) => (p as { output?: Partial<ApprovalOutput> | null }).output

/**
 * The incoming parts, with any approval already decided here kept decided:
 * the saved reply says "pending" until the run settles it, and a copy of it
 * (the run starting on what you approved) mustn't ask you again.
 */
function keepDecided(mine: Part[], incoming: Part[]): Part[] {
  const decided = new Map<string, Part>()
  for (const p of mine) {
    const output = approvalOf(p)
    if (output?.approvalId && output.status !== "pending") decided.set(output.approvalId, p)
  }
  if (!decided.size) return incoming
  let changed = false
  const parts = incoming.map((p) => {
    const output = approvalOf(p)
    const kept = output?.approvalId && output.status === "pending" ? decided.get(output.approvalId) : undefined
    if (!kept) return p
    changed = true
    return { ...p, output: approvalOf(kept) } as Part
  })
  return changed ? parts : incoming
}

/**
 * A snapshot of a reply, applied to the thread. A reply not in the thread
 * yet is one the agent started on its own (its follow-up once you've
 * decided on something it asked): it's added at the end.
 */
function apply(messages: ChatMessage[], s: ReplySnapshot): ChatMessage[] {
  if (!messages.some((m) => m.id === s.messageId)) {
    return [
      ...messages,
      {
        id: s.messageId,
        role: "assistant",
        parts: s.parts,
        metadata: {
          createdAt: new Date().toISOString(),
          status: s.status,
          error: s.error,
          ...(s.agentId && { agentId: s.agentId }),
          ...(s.handoff && { handoff: s.handoff }),
          ...(s.acting && { acting: true }),
        },
      },
    ]
  }
  return messages.map((m) =>
    m.id === s.messageId
      ? {
          ...m,
          parts: keepDecided(m.parts, s.parts),
          metadata: {
            // Who wrote it stays, whether or not this snapshot says.
            ...m.metadata,
            createdAt: m.metadata?.createdAt ?? new Date().toISOString(),
            status: s.status,
            error: s.error,
            ...(s.agentId && { agentId: s.agentId }),
            ...(s.handoff && { handoff: s.handoff }),
            // The whole message each time: no `acting`, not acting any more.
            acting: s.acting,
          },
        }
      : m,
  )
}

/** The tool output that is this approval, replaced by its new state. */
function decided(messages: ChatMessage[], approval: ApprovalOutput): ChatMessage[] {
  return messages.map((m) => ({
    ...m,
    parts: m.parts.map((p) =>
      "output" in p && (p.output as Partial<ApprovalOutput> | undefined)?.approvalId === approval.approvalId
        ? ({ ...p, output: approval } as typeof p)
        : p,
    ),
  }))
}

/**
 * The saved thread, keeping what's newer here: a reply still being written
 * may be further along live than in the database (saved every ~1.5 s).
 */
function merge(local: ChatMessage[], saved: ChatMessage[]): ChatMessage[] {
  const byId = new Map(local.map((m) => [m.id, m]))
  return saved.map((m) => {
    const mine = byId.get(m.id)
    if (!mine) return m
    if (statusOf(m) === "streaming" && statusOf(mine) === "streaming" && size(mine) > size(m)) return mine
    const parts = keepDecided(mine.parts, m.parts)
    return parts === m.parts ? m : { ...m, parts }
  })
}

/** The server ends a stuck reply about 5 s after Stop: read the chat again just after. */
const STOP_RECHECK_MS = 6_500
/** "Stopping" for at most this long. */
const STOP_GIVE_UP_MS = 30_000

/**
 * One conversation, live. Sending returns at once; the agent writes its
 * reply in the background (it carries on if the tab closes), and this
 * watches it over Inngest Realtime, each update the whole reply so far. When
 * live updates aren't flowing (connecting, a dropped connection, a hidden
 * tab) it reads the saved reply instead, so the thread is never stuck.
 */
export function useConversation({
  organisationId,
  agentId,
  conversationId,
  initialMessages,
  initialRunning = false,
  onStarted,
  onReplyFinished,
  follow = false,
}: {
  organisationId: string
  agentId: string
  conversationId: string
  initialMessages: ChatMessage[]
  /** A run was going when the conversation was loaded. */
  initialRunning?: boolean
  /** The first message was sent (a new conversation now exists). */
  onStarted?: () => void
  /** A reply finished, stopped or failed. */
  onReplyFinished?: () => void
  /**
   * Others write here on their own (a trading session's rounds, its agents'
   * talk, its stops): the saved thread is read every few seconds, whatever
   * the live updates do.
   */
  follow?: boolean
}) {
  const trpc = useTRPC()
  const queryClient = useQueryClient()
  const ids = React.useMemo(
    () => ({ organisationId, agentId, conversationId }),
    [organisationId, agentId, conversationId],
  )
  const [messages, setMessages] = React.useState(initialMessages)
  // The run, start to finish (the backend says when it's over): the chat is running throughout.
  const [running, setRunning] = React.useState(initialRunning)
  const [error, setError] = React.useState<string | null>(null)

  const writing = messages.find((m) => m.role === "assistant" && statusOf(m) === "streaming")
  // The last reply asked you something you haven't answered: the run waits on it, so the chat does too.
  const lastReply = messages.findLast((m) => m.role === "assistant")
  const waiting =
    !!lastReply &&
    statusOf(lastReply) !== "streaming" &&
    lastReply.parts.some((p) => {
      const output = (p as { output?: Partial<ApprovalOutput> | null }).output
      return !!output?.approvalId && output.status === "pending"
    })
  // You've answered what it asked and the run is doing it: busy until the run says it's done.
  const acting = messages.find((m) => m.role === "assistant" && m.metadata?.acting)
  const watching = writing && !writing.id.startsWith(TEMP) ? writing.id : (acting?.id ?? null)
  // Once it exists, the conversation is watched while open: the agent may
  // carry on by itself (e.g. after you approve something it asked).
  const saved = messages.some((m) => !m.id.startsWith(TEMP))

  /** Reads the saved thread. */
  const refresh = React.useCallback(async () => {
    try {
      const saved = await queryClient.fetchQuery({ ...trpc.conversations.get.queryOptions(ids), staleTime: 0 })
      setMessages((local) => merge(local, saved.messages))
      setRunning(saved.running)
    } catch {
      // Offline for a moment: the next poll or reconnect tries again.
    }
  }, [queryClient, trpc, ids])

  const tokens = useMutation(trpc.conversations.realtimeToken.mutationOptions())
  const live = useRealtime({
    channel: `conversation:${conversationId}`,
    topics: ["message", "run"] as const,
    // Asked on every (re)connect: catch up on what was published while away (Realtime doesn't replay).
    token: async () => {
      const { key, apiBaseUrl } = await tokens.mutateAsync(ids)
      void refresh()
      return { key, apiBaseUrl }
    },
    enabled: saved,
    key: conversationId,
    autoCloseOnTerminal: false,
    historyLimit: 1,
  })

  // Each update is the whole reply so far: the latest one is the truth.
  // Applied as it arrives (during render: https://react.dev/reference/react/useState#storing-information-from-previous-renders).
  const latest = live.messages.byTopic.message
  const [applied, setApplied] = React.useState(latest)
  if (latest !== applied) {
    setApplied(latest)
    if (latest?.data) setMessages((m) => apply(m, latest.data as ReplySnapshot))
  }
  // The run started, or is over.
  const run = live.messages.byTopic.run
  const [appliedRun, setAppliedRun] = React.useState(run)
  if (run !== appliedRun) {
    setAppliedRun(run)
    if (run?.data) setRunning((run.data as { running: boolean }).running)
  }

  // While a reply is being written, read the saved one now and then.
  const connected = live.connectionStatus === "open"
  // So too while the run goes on with nothing being written (waiting for you, doing what you approved).
  React.useEffect(() => {
    if (!watching && !running) return
    const timer = setInterval(() => void refresh(), connected ? POLL_MS.live : POLL_MS.offline)
    return () => clearInterval(timer)
  }, [watching, running, connected, refresh])

  // Followed: read now (it may have just started), then every few seconds; once more when it stops.
  const followed = React.useRef(follow)
  React.useEffect(() => {
    const was = followed.current
    followed.current = follow
    if (!follow && !was) return
    const now = setTimeout(() => void refresh(), 0)
    if (!follow) return () => clearTimeout(now)
    const timer = setInterval(() => void refresh(), connected ? FOLLOW_MS.live : FOLLOW_MS.offline)
    return () => {
      clearTimeout(now)
      clearInterval(timer)
    }
  }, [follow, connected, refresh])

  // A reply that was being written isn't any more.
  const previous = React.useRef(watching)
  React.useEffect(() => {
    if (previous.current && !watching) onReplyFinished?.()
    previous.current = watching
  }, [watching, onReplyFinished])

  // Seen while open and visible: once a reply has finished, it isn't unread
  // (the sidebar's badge). Again when the tab comes back into view.
  const { mutate: markRead } = useMutation(
    trpc.conversations.read.mutationOptions({
      // The history's unread dot goes too.
      onSuccess: () =>
        void queryClient.invalidateQueries(
          trpc.conversations.list.queryFilter({ organisationId, agentId }),
        ),
    }),
  )
  const lastFinished = messages.findLast(
    (m) => m.role === "assistant" && statusOf(m) !== "streaming" && !m.id.startsWith(TEMP),
  )?.id
  React.useEffect(() => {
    if (!saved || watching) return
    const mark = () => {
      if (document.visibilityState === "visible") markRead(ids)
    }
    mark()
    document.addEventListener("visibilitychange", mark)
    return () => document.removeEventListener("visibilitychange", mark)
  }, [saved, watching, lastFinished, ids, markRead])

  const sendMutation = useMutation(trpc.conversations.send.mutationOptions())
  const send = React.useCallback(
    async (text: string): Promise<boolean> => {
      setError(null)
      setRunning(true)
      const now = new Date().toISOString()
      const userId = `${TEMP}${crypto.randomUUID()}`
      const replyId = `${TEMP}${crypto.randomUUID()}`
      // Shown at once; swapped for the saved messages when the send returns.
      setMessages((m) => [
        ...m,
        { id: userId, role: "user", parts: [{ type: "text", text }], metadata: { createdAt: now, status: "done" } },
        { id: replyId, role: "assistant", parts: [], metadata: { createdAt: now, status: "streaming" } },
      ])
      try {
        const turn = await sendMutation.mutateAsync({ ...ids, text, timeZone: timeZone() })
        posthog.capture("chat_message_sent", { agent_id: ids.agentId, conversation_id: ids.conversationId })
        setMessages((m) =>
          m.map((x) => (x.id === userId ? turn.userMessage : x.id === replyId ? turn.assistantMessage : x)),
        )
        onStarted?.()
        return true
      } catch (e) {
        setMessages((m) => m.filter((x) => x.id !== userId && x.id !== replyId))
        setError(errorInfo(e).message)
        // Refused (a run is going) or failed: how it really stands.
        void refresh()
        return false
      }
    },
    [ids, sendMutation, onStarted, refresh],
  )

  const stopMutation = useMutation(trpc.conversations.stop.mutationOptions())
  // Stop pressed: "stopping" until the run is really over (the server ends a
  // stuck reply itself within seconds), not just until it took the request.
  const [stopAsked, setStopAsked] = React.useState(false)
  if (stopAsked && !running) setStopAsked(false)
  React.useEffect(() => {
    if (!stopAsked) return
    // Never stuck on "stopping": by then the run has said how it stands.
    const t = setTimeout(() => {
      setStopAsked(false)
      void refresh()
    }, STOP_GIVE_UP_MS)
    return () => clearTimeout(t)
  }, [stopAsked, refresh])
  const stop = React.useCallback(() => {
    setStopAsked(true)
    stopMutation.mutate(ids, {
      // The run says when it's over; read how it stands meanwhile, and again
      // once the server has ended a reply whose writer was stuck.
      onSuccess: () => {
        void refresh()
        setTimeout(() => void refresh(), STOP_RECHECK_MS)
      },
      onError: (e) => {
        setStopAsked(false)
        setError(errorInfo(e).message)
      },
    })
  }, [ids, stopMutation, refresh])

  const retryMutation = useMutation(trpc.conversations.retry.mutationOptions())
  const retry = React.useCallback(
    (messageId: string) => {
      setError(null)
      retryMutation.mutate(
        { ...ids, messageId, timeZone: timeZone() },
        {
          onSuccess: (message) => {
            setRunning(true)
            setMessages((m) => m.map((x) => (x.id === message.id ? message : x)))
          },
          onError: (e) => setError(errorInfo(e).message),
        },
      )
    },
    [ids, retryMutation],
  )

  const decideMutation = useMutation(trpc.conversations.decide.mutationOptions())
  /**
   * Approves, or turns down, something the agent asked to do (`edit`: the
   * user's own wording for an email, or the time they picked; `alwaysAllow`:
   * and don't ask about things like this again). Resolves false if it couldn't be recorded.
   */
  const decide = React.useCallback(
    async (
      approvalId: string,
      approved: boolean,
      edit?: { body?: string; choice?: string; input?: Record<string, unknown>; alwaysAllow?: boolean },
    ): Promise<boolean> => {
      setError(null)
      try {
        const approval = await decideMutation.mutateAsync({
          ...ids,
          approvalId,
          approved,
          body: edit?.body,
          choice: edit?.choice,
          input: edit?.input,
          alwaysAllow: edit?.alwaysAllow,
        })
        posthog.capture("agent_action_decided", {
          agent_id: ids.agentId,
          conversation_id: ids.conversationId,
          approved,
          edited: !!(edit?.body || edit?.choice || edit?.input),
          always_allow: !!edit?.alwaysAllow,
        })
        setMessages((m) => decided(m, approval))
        // Whether it's being done now (acting), even if live updates aren't flowing.
        void refresh()
        // The agent's page shows the new setting.
        if (edit?.alwaysAllow) void queryClient.invalidateQueries(trpc.agents.approvalMode.queryFilter())
        return true
      } catch (e) {
        const info = errorInfo(e)
        // Already decided (elsewhere, or a moment ago): no error, just show how it stands.
        if (info.code !== "CONFLICT") setError(info.message)
        void refresh()
        return false
      }
    },
    [ids, decideMutation, refresh, queryClient, trpc],
  )

  // The run, for the whole app to read (the composer, and anything else): useRun(conversationId).
  const setRun = useSessionStore((s) => s.setRun)
  const dropRun = useSessionStore((s) => s.dropRun)
  const sending = sendMutation.isPending
  React.useEffect(() => {
    setRun(conversationId, {
      running,
      writing: !!writing,
      waiting,
      acting: !!acting && !writing,
      sending,
    })
  }, [conversationId, running, writing, waiting, acting, sending, setRun])
  React.useEffect(() => () => dropRun(conversationId), [conversationId, dropRun])

  return {
    messages,
    decide,
    send,
    stop,
    /** Stop was pressed and the run isn't over yet. */
    stopping: stopMutation.isPending || stopAsked,
    retry,
    /** Sending, stopping or retrying failed. */
    error,
    clearError: () => setError(null),
  }
}
