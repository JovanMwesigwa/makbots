import { z } from "zod"

import type {
  ApprovalOutput,
  ChatMessage,
  Conversation,
  ConversationSummary,
  RealtimeToken,
  StartedTurn,
} from "@/lib/api/types"
import { backend } from "@/server/backend"
import { createTRPCRouter, protectedProcedure } from "@/trpc/init"

const agentInput = z.object({ organisationId: z.uuid(), agentId: z.uuid() })
const conversationInput = agentInput.extend({ conversationId: z.uuid() })
/** The browser's IANA time zone, so the agent knows the user's date and time. */
const timeZone = z.string().max(64).optional()

const base = ({ organisationId, agentId }: z.infer<typeof agentInput>) =>
  `/organisations/${organisationId}/agents/${agentId}/conversations`
const one = (input: z.infer<typeof conversationInput>) => `${base(input)}/${input.conversationId}`

/**
 * The user's conversations with an agent (private to them). Sending returns
 * at once: the agent writes its reply in the background (Inngest), and the
 * browser watches it over Realtime with `realtimeToken`.
 */
export const conversationsRouter = createTRPCRouter({
  list: protectedProcedure
    .input(agentInput)
    .query(({ ctx, input }) => backend<ConversationSummary[]>(base(input), { token: ctx.accessToken })),

  get: protectedProcedure
    .input(conversationInput)
    .query(({ ctx, input }) => backend<Conversation>(one(input), { token: ctx.accessToken })),

  delete: protectedProcedure
    .input(conversationInput)
    .mutation(({ ctx, input }) => backend<void>(one(input), { method: "DELETE", token: ctx.accessToken })),

  /** Sends a message; the first of a new conversation id creates it. */
  send: protectedProcedure
    .input(conversationInput.extend({ text: z.string().trim().min(1).max(20_000), timeZone }))
    .mutation(({ ctx, input }) =>
      backend<StartedTurn>(`${one(input)}/messages`, {
        method: "POST",
        body: { text: input.text, timeZone: input.timeZone },
        token: ctx.accessToken,
      }),
    ),

  /** Writes the last reply again (it failed or was stopped). */
  retry: protectedProcedure
    .input(conversationInput.extend({ messageId: z.uuid(), timeZone }))
    .mutation(({ ctx, input }) =>
      backend<ChatMessage>(`${one(input)}/messages/${input.messageId}/retry`, {
        method: "POST",
        body: { timeZone: input.timeZone },
        token: ctx.accessToken,
      }),
    ),

  /** Stops the reply being written; it's kept as far as it got. */
  stop: protectedProcedure
    .input(conversationInput)
    .mutation(({ ctx, input }) => backend<void>(`${one(input)}/stop`, { method: "POST", token: ctx.accessToken })),

  /** Approves, or turns down, something the agent asked to do; the agent then carries on. */
  decide: protectedProcedure
    .input(
      conversationInput.extend({
        approvalId: z.uuid(),
        approved: z.boolean(),
        reason: z.string().max(500).optional(),
        /** The text approved, as the user edited it (an email's body). */
        body: z.string().max(20_000).optional(),
        /** Which of the options offered the user picked (a time's id). */
        choice: z.string().max(100).optional(),
        /** What was asked, as the user changed it on its card (a schedule's fields). */
        input: z.record(z.string(), z.unknown()).optional(),
        /** Approving, and letting the agent do things like this without asking from now on. */
        alwaysAllow: z.boolean().optional(),
      }),
    )
    .mutation(({ ctx, input }) =>
      backend<ApprovalOutput>(`${one(input)}/approvals/${input.approvalId}`, {
        method: "POST",
        body: {
          approved: input.approved,
          reason: input.reason,
          body: input.body,
          choice: input.choice,
          input: input.input,
          alwaysAllow: input.alwaysAllow,
        },
        token: ctx.accessToken,
      }),
    ),

  /** The user has seen the conversation: its replies aren't unread any more. */
  read: protectedProcedure
    .input(conversationInput)
    .mutation(({ ctx, input }) => backend<void>(`${one(input)}/read`, { method: "POST", token: ctx.accessToken })),

  /** Read access to the conversation's live replies, for useRealtime. A mutation: a fresh token each time. */
  realtimeToken: protectedProcedure
    .input(conversationInput)
    .mutation(({ ctx, input }) => backend<RealtimeToken>(`${one(input)}/realtime-token`, { token: ctx.accessToken })),
})
