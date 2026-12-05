"use client"

import { useQuery } from "@tanstack/react-query"

import { connectionOf } from "@/components/apps/apps-catalog"
import { AISend, type DraftEmail, type SendStatus } from "@/components/kokonutui/ai-send"
import type { ApprovalOutput } from "@/lib/api/types"
import { useTRPC } from "@/trpc/client"

type Decide = (approvalId: string, approved: boolean, edit?: { body?: string; choice?: string }) => Promise<boolean>

/** The email as the agent wrote it (gmail_send_email's input), tidied as the backend does. */
export function draftOf(input: unknown): DraftEmail | null {
  const i = input as Partial<Record<"to" | "cc" | "bcc", unknown>> & { subject?: unknown; body?: unknown }
  const list = (v: unknown) =>
    Array.isArray(v) ? [...new Set(v.filter((a): a is string => typeof a === "string").map((a) => a.trim()).filter(Boolean))] : []
  if (!i || typeof i.subject !== "string" || typeof i.body !== "string") return null
  return {
    to: list(i.to),
    cc: list(i.cc),
    bcc: list(i.bcc),
    subject: i.subject.replace(/\s+/g, " ").trim(),
    body: i.body.trim(),
  }
}

/**
 * An agent's email waiting for the user (gmail_send_email), as a draft in
 * the chat: they can reword it, Send (with a few seconds to undo) approves
 * it as they left it, "Don't send" turns it down. Then it folds to what
 * became of it.
 */
export function EmailApproval({
  approval,
  draft,
  onDecide,
}: {
  approval: ApprovalOutput
  draft: DraftEmail
  onDecide: Decide
}) {
  const trpc = useTRPC()
  const connections = useQuery(trpc.integrations.list.queryOptions())
  const from = connectionOf("gmail", connections.data)?.accountEmail

  let status: SendStatus = "draft"
  let error: string | undefined
  switch (approval.status) {
    case "denied":
      status = "declined"
      error = approval.reason ? `You turned it down: ${approval.reason}` : "You turned it down."
      break
    case "expired":
      status = "declined"
      error = "Nobody answered in time."
      break
    case "approved":
      if (approval.error) {
        status = "failed"
        error = approval.error
      } else status = approval.result === undefined ? "sending" : "sent"
  }

  const send = async (final: DraftEmail) => {
    // Only the user's own wording is passed on: otherwise it goes as written.
    const edit = final.body.trim() !== draft.body ? { body: final.body } : undefined
    if (!(await onDecide(approval.approvalId, true, edit))) throw new Error("It didn't send. Try again.")
  }

  return (
    <AISend
      draft={{ ...draft, from }}
      status={status}
      error={error}
      onSend={send}
      onDecline={() => void onDecide(approval.approvalId, false)}
    />
  )
}
