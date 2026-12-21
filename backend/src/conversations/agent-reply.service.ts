import { PrismaService } from '../prisma/prisma.service.js';
import {
  scopedTools,
  scopeNote,
  tradingScope,
} from '../playbooks/trading-scope.js';
import type { SessionRole } from '../trading-sessions/session-book.js';
import {
  endedNote,
  JUST_ENDED_MS,
  sessionNote,
  sessionTools,
} from '../trading-sessions/session-scope.js';
import { slashToolPrefixes } from './slash-commands.js';
import { Injectable, Logger } from '@nestjs/common';
import { AiModelError, AiService } from '@nestjs/ai';
import { convertToModelMessages, readUIMessageStream } from 'ai';
import {
  AgentModels,
  isAvailabilityError,
  type ResolvedModel,
} from '../ai/agent-models.service.js';
import { PROVIDER_DEFINITIONS } from '../ai/ai-providers.js';
import { isModelGone, modelOfError } from '../ai/working-model.js';
import { GrantsService } from '../integrations/grants/grants.service.js';
import { toolsOf } from '../integrations/integration.js';
import { integrationNamed } from '../integrations/registry.js';
import { ApprovalsService } from '../tools/approvals.service.js';
import { replyContext } from '../tools/reply-context.js';
import { toolsFor } from '../tools/tool-catalog.js';
import type { HandedOff } from '../integrations/grants/access.tools.js';
import { handoffIn } from '../tools/handoff.tools.js';
import {
  followUpNote,
  handoffNote,
  instructionsFor,
  nameOf,
  teammateNote,
} from './agent-instructions.js';
import {
  type ChatMessage,
  withoutMarksIn,
  withoutTextAfterAsking,
  withoutTeammateMarks,
} from './chat-history.js';
import type { ReplyRequest } from './chat-queue.js';
import { AgentTasks } from './agent-tasks.js';
import {
  ChatRealtime,
  snapshotOf,
  type ReplySnapshot,
} from './chat-realtime.js';
import {
  ConversationsService,
  type FinishedReply,
} from './conversations.service.js';
import { describe } from './reply-errors.js';

/** Live snapshots at most this often: each publish counts against Inngest's Realtime allowance. */
const PUBLISH_EVERY_MS = 150;
/** The partial reply is saved (and Stop checked) this often, so a reopened chat shows it. */
const SAVE_EVERY_MS = 1_500;
/** Model calls in one reply while it uses tools. */
const MAX_STEPS = 8;

/** How a reply ended, and the approvals it's waiting for. */
export interface WrittenReply {
  status: string;
  /** Approvals asked for in this reply and still undecided. */
  approvals: string[];
  /** A task it handed to a teammate (hand_off), who replies next. */
  handoff?: { agentId: string; task: string; details: string[] };
  /** The agent that wrote it. */
  agentId?: string;
}

/**
 * Writes an agent's reply in the background (the `agent-reply` Inngest
 * function runs it): streams the model, publishes the reply as it grows to
 * the conversation's Realtime channel, saves it as it goes, and finishes it.
 * It doesn't depend on the browser: close the laptop, and the reply is there
 * when you come back.
 */
@Injectable()
export class AgentReplyService {
  private readonly logger = new Logger(AgentReplyService.name);
  /** Replies being written in this process, to stop at once (the database flag reaches the others). */
  private readonly running = new Map<string, { abort(): void }>();

  constructor(
    private readonly ai: AiService,
    private readonly agentModels: AgentModels,
    private readonly conversations: ConversationsService,
    private readonly realtime: ChatRealtime,
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly tasks: AgentTasks,
    private readonly prisma: PrismaService,
  ) {}

  /** Stops replies being written here now; replies elsewhere see the flag within SAVE_EVERY_MS. */
  stopLocal(messageIds: string[]): void {
    for (const id of messageIds) this.running.get(id)?.abort();
  }

  /**
   * Ends replies the user stopped that their writer hasn't ended: its
   * process is gone (restarted, redeployed) or it's stuck in a long tool.
   * Stopped with what was saved of them, shown so in the chat, their
   * requests let go; the conversation is free again.
   */
  async forceStop(conversationId: string, messageIds: string[]): Promise<void> {
    const live = this.publisher(conversationId);
    let ended = 0;
    for (const messageId of messageIds) {
      const message = await this.conversations.forceStop(messageId);
      if (!message) continue;
      ended++;
      this.running.delete(messageId);
      await live.send({
        messageId,
        status: message.metadata!.status,
        parts: message.parts,
      });
      await this.approvals.expire(messageId);
      await this.tasks.refresh(messageId);
    }
    if (!ended) return;
    await this.conversations.endRun(conversationId);
    await this.realtime
      .publishRun(conversationId, false)
      .catch(() => undefined);
  }

  /**
   * Writes the reply. Its tools run as it goes; a tool that needs a
   * person's approval only asks, and the reply returns the approvals it's
   * waiting for (the run then waits for them: ReplyRunner).
   */
  async write(request: ReplyRequest): Promise<WrittenReply> {
    const { messageId } = request;
    const ctx = await this.conversations.forReply(messageId);
    // Already written (a duplicate event or a retried run that had finished):
    // whatever it asked for is still to be decided.
    if (!ctx)
      return { status: 'skipped', approvals: await this.waiting(messageId) };
    return replyContext.run(
      {
        organisationId: ctx.organisationId,
        agentId: ctx.agent.id,
        conversationId: ctx.id,
        messageId,
        userId: ctx.user.id,
        timeZone: request.timeZone,
      },
      () => this.compose(request, ctx),
    );
  }

  private async compose(
    request: ReplyRequest,
    ctx: NonNullable<Awaited<ReturnType<ConversationsService['forReply']>>>,
  ): Promise<WrittenReply> {
    const { messageId } = request;
    const conversationId = ctx.id;
    // A teammate's reply says who's writing it, and the task it was handed.
    const live = this.publisher(conversationId, {
      ...(ctx.agent.id !== ctx.ownerAgentId && { agentId: ctx.agent.id }),
      ...(ctx.handoff && { handoff: ctx.handoff }),
    });
    // Working from the start (a follow-up, a teammate's turn): thinking counts.
    this.realtime.replyStarted(conversationId);

    const finish = async (finished: FinishedReply): Promise<WrittenReply> => {
      // Any teammate mark the model copied into its own words is dropped.
      // Nor is what it wrote under a card asking the user to approve something.
      const reply = {
        ...finished,
        parts: withoutTextAfterAsking(withoutMarksIn(finished.parts)),
      };
      const message = await this.conversations.finishReply(
        conversationId,
        messageId,
        reply,
      );
      // Stop ended it while this writer was stuck (forceStop): it stays stopped.
      if (
        message.metadata?.status === 'stopped' &&
        reply.status !== 'STOPPED'
      ) {
        await this.approvals.expire(messageId);
        return { status: 'STOPPED', approvals: [], agentId: ctx.agent.id };
      }
      await live.send({
        messageId,
        status: message.metadata!.status,
        parts: message.parts,
        ...(message.metadata?.error && { error: message.metadata.error }),
      });
      // A stopped or failed reply's requests won't be acted on.
      if (reply.status !== 'DONE') await this.approvals.expire(messageId);
      await this.tasks.refresh(messageId);
      // Handed over with hand_off, or, always allowed, instead of asking for access.
      const handoff =
        reply.status === 'DONE'
          ? (handoffIn(reply.parts) ?? (await this.autoHandoff(messageId)))
          : null;
      return {
        status: reply.status,
        approvals: reply.status === 'DONE' ? await this.waiting(messageId) : [],
        agentId: ctx.agent.id,
        ...(handoff && {
          handoff: {
            agentId: handoff.agentId,
            task: handoff.task,
            details: handoff.details,
          },
        }),
      };
    };

    if (ctx.stopRequested) return finish({ status: 'STOPPED', parts: [] });

    let chosen: ResolvedModel;
    try {
      chosen = await this.agentModels.forAgent(ctx.agent.id);
    } catch (error) {
      // No model or no key any more (changed since the message was sent).
      return finish({
        status: 'FAILED',
        parts: [],
        error: error instanceof Error ? error.message : String(error),
      });
    }
    const errorText = (error: unknown) =>
      describe(error, chosen.provider).message;

    const [
      fallbacks,
      granted,
      requestable,
      connectable,
      teammates,
      tasks,
      alwaysAllow,
    ] = await Promise.all([
      this.agentModels.fallbacksFor(ctx.organisationId, chosen),
      this.grants.toolsFor(ctx.user.id, ctx.agent.id),
      this.grants.requestable(ctx.user.id, ctx.agent.id),
      this.grants.connectable(ctx.user.id),
      this.grants
        .abilities(
          ctx.user.id,
          ctx.teammates.map((t) => t.id),
        )
        .then((can) =>
          ctx.teammates.map((t) => ({ ...t, can: can.get(t.id) ?? [] })),
        ),
      this.tasks.recent(ctx.user.id, ctx.agent.id),
      this.approvals.alwaysAllows(ctx.user.id, ctx.agent.id),
    ]);
    const candidates = [chosen, ...fallbacks];
    // On the user's connected apps it sees every function, granted or not:
    // calling one it hasn't got (or has lost) asks the user for it instead
    // of failing. And it can ask for access up front (request_access), or
    // ask the user to connect an app they haven't yet (request_connect).
    const askable = requestable.flatMap((r) => {
      const integration = integrationNamed(r.integration);
      return integration ? toolsOf(integration) : [];
    });
    // An app it used earlier in this chat, not connected now (disconnected,
    // a wallet deleted): models call its functions again from the history,
    // so they're offered, and calling one shows the card to connect it (or
    // create the wallet) instead of failing. Other unconnected apps are
    // asked for with request_connect, keeping the tools few.
    const usedBefore = new Set(
      ctx.history.flatMap((m) =>
        m.parts.flatMap((p) =>
          p.type.startsWith('tool-') ? [p.type.slice('tool-'.length)] : [],
        ),
      ),
    );
    const connectableTools = connectable.flatMap((c) => {
      const integration = integrationNamed(c.integration);
      const fns = integration ? toolsOf(integration) : [];
      return fns.some((f) => usedBefore.has(f)) ? fns : [];
    });
    const tools = toolsFor(ctx.agent.tools, [
      ...new Set([
        ...granted,
        ...(requestable.length ? [...askable, 'request_access'] : []),
        ...(connectable.length ? [...connectableTools, 'request_connect'] : []),
        // Tagging a teammate to take a task over.
        ...(teammates.length ? ['hand_off'] : []),
        // Reading up on the tasks it gave or took.
        ...(tasks.length ? ['task_details'] : []),
      ]),
    ]);
    const notConnected = tools.notConnected.filter(
      (key) =>
        !requestable.some((r) => r.integration === key) &&
        !connectable.some((c) => c.integration === key),
    );
    // A "/" shortcut the user just sent uses its own tools alone, not
    // those of what the chat was about before (slashToolPrefixes).
    const last = ctx.history.at(-1);
    const shortcut =
      last?.role === 'user' && !ctx.followUpOf && !ctx.handoff
        ? slashToolPrefixes(
            last.parts
              .flatMap((p) => (p.type === 'text' ? [p.text] : []))
              .join(' '),
          )
        : null;
    // A trading playbook's chat: its tools, held to its mode (trading-scope.ts);
    // then a shortcut narrows those, as in any chat.
    const scope = await tradingScope(this.prisma, conversationId);
    // A trading session running in this (group) chat: its tools, by role.
    const session = await this.prisma.tradingSession.findFirst({
      where: { conversationId, status: 'running' },
    });
    // …or one that ended moments ago (its last round's replies are still coming).
    const ended = session
      ? null
      : await this.prisma.tradingSession.findFirst({
          where: {
            conversationId,
            status: 'ended',
            endedAt: { gte: new Date(Date.now() - JUST_ENDED_MS) },
          },
          select: { mode: true, endReason: true },
        });
    const offered = session
      ? sessionTools(
          granted,
          (session.roles as Record<string, SessionRole>)[ctx.agent.id],
          Object.values(session.roles as Record<string, SessionRole>).includes(
            'risk',
          ),
        )
      : scope
        ? scopedTools(scope, tools.names)
        : tools.names;
    const usable = await this.approvals.usable(
      ctx.user,
      ctx.organisationId,
      shortcut
        ? offered.filter(
            (name) =>
              shortcut.some((prefix) => name.startsWith(prefix)) ||
              name === 'request_access' ||
              name === 'request_connect',
          )
        : offered,
    );
    // Replies a teammate wrote are marked as theirs, so the agent doesn't take them for its own.
    const names = new Map([
      [ctx.agent.id, ctx.agent.name],
      ...ctx.teammates.map((t) => [t.id, t.name] as const),
    ]);
    // A teammate's reply goes in as a note from outside the agent's own
    // turns (its words, not its tool calls): marked inside the agent's turn,
    // models copy the mark into their own replies.
    const history = ctx.history.flatMap((m): ChatMessage[] => {
      const writer = m.metadata?.agentId ?? ctx.ownerAgentId;
      if (m.role !== 'assistant' || writer === ctx.agent.id) return [m];
      const said = withoutTeammateMarks(
        m.parts
          .flatMap((p) => (p.type === 'text' ? [p.text] : []))
          .join('\n')
          .trim(),
      );
      // In a team chat, what their tools found is shared too.
      const found = ctx.group ? toolResultsIn(m.parts) : [];
      if (!said && found.length === 0) return [];
      return [
        {
          ...m,
          role: 'user',
          parts: [
            {
              type: 'text',
              text: teammateNote(
                names.get(writer) ?? 'A teammate',
                said,
                found,
              ),
            },
          ],
        },
      ];
    });
    const messages = await convertToModelMessages(history, {
      ignoreIncompleteToolCalls: true,
    });
    if (ctx.followUpOf) {
      const settled = await this.approvals.forMessage(ctx.followUpOf);
      messages.push({ role: 'user', content: followUpNote(settled) });
    }
    if (ctx.handoff) {
      messages.push({
        role: 'user',
        content: handoffNote(
          names.get(ctx.handoff.fromAgentId) ?? 'A teammate',
          nameOf(ctx.user),
          ctx.handoff,
        ),
      });
    }

    const answer = this.ai.streamText({
      label: 'chat',
      model: chosen.model,
      // Overloaded or down (after the retries): a backup model answers.
      fallback: fallbacks.map((f) => f.model),
      fallbackIf: isAvailabilityError,
      instructions:
        instructionsFor(ctx.agent, {
          userName: nameOf(ctx.user),
          timeZone: request.timeZone,
          tools: {
            available: usable,
            notConnected,
            requestable,
            connectable,
          },
          teammates,
          group: ctx.group ?? undefined,
          handedBy: ctx.handoff
            ? (names.get(ctx.handoff.fromAgentId) ?? 'a teammate')
            : undefined,
          tasks,
          alwaysAllow,
        }) +
        (session
          ? sessionNote(session, ctx.agent.id, [ctx.agent, ...ctx.teammates])
          : ended
            ? endedNote(ended)
            : scope
              ? scopeNote(scope)
              : ''),
      messages,
      tools: usable,
      // Agent functions run for the conversation's user (the global guards check them).
      caller: { user: ctx.user },
      maxSteps: MAX_STEPS,
    });
    this.running.set(messageId, answer);

    let parts: unknown[] = [];
    let saved: unknown[] = parts;
    let stopped = false;
    let lastPublish = 0;
    // Saves the reply so far, and stops if the user asked (from any browser, on any server).
    const checkpoint = setInterval(() => {
      const snapshot = parts;
      const save =
        snapshot === saved
          ? this.conversations.stopRequested(messageId)
          : this.conversations.savePartial(messageId, snapshot);
      saved = snapshot;
      save
        .then((stop) => {
          if (stop && !stopped) {
            stopped = true;
            answer.abort();
          }
        })
        .catch((error: unknown) =>
          this.logger.warn(`Couldn't save a partial reply: ${String(error)}`),
        );
    }, SAVE_EVERY_MS);

    try {
      for await (const message of readUIMessageStream<ChatMessage>({
        stream: answer.toUIMessageStream({ errorText }),
      })) {
        // Shown (and saved) without anything written under an approval card.
        parts = withoutTextAfterAsking(message.parts);
        const now = Date.now();
        if (now - lastPublish >= PUBLISH_EVERY_MS) {
          lastPublish = now;
          void live.send({ messageId, status: 'streaming', parts });
        }
      }
      const result = await answer.result;
      const used =
        candidates.find((c) => c.modelId === result.model.modelId) ?? chosen;
      return await finish({
        status: 'DONE',
        parts,
        provider: used.provider,
        model: used.modelId,
        usage: result.usage,
        finishReason: result.finishReason,
      });
    } catch (error) {
      if (stopped || (await this.conversations.stopRequested(messageId))) {
        return await finish({ status: 'STOPPED', parts });
      }
      this.logger.warn(`A reply failed: ${String(error)}`);
      return await finish({
        status: 'FAILED',
        parts,
        error:
          (await this.whenModelGone(ctx.organisationId, candidates, error)) ??
          describe(error, chosen.provider).message,
      });
    } finally {
      clearInterval(checkpoint);
      this.running.delete(messageId);
    }
  }

  /**
   * The provider retired the model (it still lists it): it's replaced where
   * it's set (AgentModels.modelGone), and the user is told so, rather than
   * shown the provider's message about it.
   */
  private async whenModelGone(
    organisationId: string,
    candidates: ResolvedModel[],
    error: unknown,
  ): Promise<string | undefined> {
    // After backups: each attempt's own failure. A backup the provider won't
    // serve is left out of the picks from now on; the chosen model's decides.
    const attempts = error instanceof AiModelError ? error.attempts : [];
    const chosen = candidates[0].modelId;
    for (const attempt of attempts) {
      if (attempt.model.modelId === chosen || !isModelGone(attempt.error))
        continue;
      const backup = candidates.find(
        (c) => c.modelId === attempt.model.modelId,
      );
      if (backup)
        await this.agentModels
          .modelGone(organisationId, backup.provider, backup.modelId)
          .catch(() => undefined);
    }
    const own = attempts.length
      ? attempts.filter((a) => a.model.modelId === chosen).at(-1)?.error
      : error;
    if (!isModelGone(own)) return undefined;
    const modelId = modelOfError(own) ?? candidates[0].modelId;
    const gone = candidates.find((c) => c.modelId === modelId) ?? candidates[0];
    const healed = await this.agentModels
      .modelGone(organisationId, gone.provider, gone.modelId)
      .catch(() => undefined);
    const lead = `${PROVIDER_DEFINITIONS[gone.provider].name} no longer offers ${gone.modelId} to your key`;
    if (healed?.defaultModel)
      return `${lead}, so your default model is now ${healed.defaultModel}. Send your message again.`;
    if (healed?.agentsReset)
      return `${lead}, so this agent now uses your default model. Send your message again.`;
    return `${lead}. Choose another model in Settings → Models, then send your message again.`;
  }

  /** Approvals the reply asked for that are still undecided. */
  /**
   * What the reply asked the user for, for the run to wait on and settle:
   * all of it, not just what's still pending. The user may already have
   * decided while the reply was being written (the card shows as soon as
   * the tool asks), and that still has to be done, and shown, once the
   * reply is saved. Done without asking (always allowed) isn't waited on.
   */
  private async waiting(messageId: string): Promise<string[]> {
    const rows = await this.approvals.forMessage(messageId);
    return rows.filter((r) => !r.autoApproved).map((r) => r.id);
  }

  /** Always allowed, a request for access went straight to a teammate who has it: they take over. */
  private async autoHandoff(messageId: string) {
    const rows = await this.approvals.forMessage(messageId);
    for (const row of rows.reverse()) {
      if (!row.autoApproved) continue;
      const handedOff = (row.result as { handedOff?: HandedOff } | null)
        ?.handedOff;
      if (handedOff?.agentId)
        return {
          agentId: handedOff.agentId,
          task: handedOff.task,
          details: handedOff.details,
        };
    }
    return null;
  }

  /** The run gave up (retries exhausted, crashed): a reply still being written is marked failed. */
  async giveUp(request: ReplyRequest): Promise<void> {
    await this.approvals.expire(request.messageId);
    // Nothing is being done for the user any more: the chat isn't busy.
    for (const id of await this.conversations.actingIn(
      request.conversationId,
    )) {
      const cleared = await this.conversations.setActing(id, false);
      if (cleared)
        await this.publisher(request.conversationId).send(snapshotOf(cleared));
    }
    // The run is over: the chat isn't running any more.
    await this.conversations.endRun(request.conversationId);
    await this.realtime
      .publishRun(request.conversationId, false)
      .catch(() => undefined);
    const ctx = await this.conversations.forReply(request.messageId);
    if (!ctx) return;
    const message = await this.conversations.finishReply(
      ctx.id,
      request.messageId,
      {
        status: 'FAILED',
        parts: [],
        error: "The reply couldn't be finished. Try again.",
      },
    );
    await this.tasks.refresh(message.id);
    await this.publisher(ctx.id).send({
      messageId: message.id,
      status: 'failed',
      parts: [],
      error: message.metadata?.error,
    });
  }

  /**
   * Publishes snapshots in order, latest wins: while one is being sent, newer
   * ones replace each other, so a slow publish never delivers an old reply
   * after a newer one. A failed publish is logged: the saved reply is the
   * truth, and the browser reloads it.
   */
  private publisher(
    conversationId: string,
    writer: Pick<ReplySnapshot, 'agentId' | 'handoff'> = {},
  ) {
    let queued: ReplySnapshot | null = null;
    let sending: Promise<void> | null = null;
    const pump = async () => {
      while (queued) {
        const next = queued;
        queued = null;
        await this.realtime
          .publish(conversationId, next)
          .catch((error: unknown) =>
            this.logger.warn(`Couldn't publish a reply: ${String(error)}`),
          );
      }
      sending = null;
    };
    return {
      send: (snapshot: ReplySnapshot): Promise<void> => {
        queued = { ...snapshot, ...writer };
        sending ??= pump();
        return sending;
      },
    };
  }
}

/** How much of one tool's result a teammate's note carries. */
const SHARED_RESULT_CHARS = 2_000;

/**
 * The results of the tools a reply used ("- wallet_balance: {…}"), cut
 * short, for its teammates in a team chat. Handing over isn't a result.
 */
function toolResultsIn(parts: readonly unknown[]): string[] {
  return (parts as { type?: string; state?: string; output?: unknown }[])
    .filter(
      (p) =>
        p.type?.startsWith('tool-') &&
        p.type !== 'tool-hand_off' &&
        p.state === 'output-available',
    )
    .map((p) => {
      const result = JSON.stringify(p.output) ?? '';
      const short =
        result.length > SHARED_RESULT_CHARS
          ? `${result.slice(0, SHARED_RESULT_CHARS)}…`
          : result;
      return `- ${p.type!.slice('tool-'.length)}: ${short}`;
    });
}
