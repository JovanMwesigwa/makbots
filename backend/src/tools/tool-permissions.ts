import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor,
} from '@nestjs/common';
import { AiExecutionContext, type AiContextType } from '@nestjs/ai';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { AccessTools } from '../integrations/grants/access.tools.js';
import { GrantsService } from '../integrations/grants/grants.service.js';
import { integrationOf } from '../integrations/registry.js';
import { ApprovalsService } from './approvals.service.js';
import {
  handedOver,
  replyContext,
  type ReplyContext,
} from './reply-context.js';

/** A tool call about to run, as the rules see it. */
export interface ToolCall {
  tool: string;
  toolCallId: string;
  reply: ReplyContext;
}

/**
 * One rule a call must pass. It answers the model instead of running the
 * tool (why not, and what to do), or `undefined` to let the next rule look.
 */
type ToolRule = (call: ToolCall) => Promise<unknown>;

/** What a call answers when it has to wait for the user's answers first. For the model: the chat doesn't show it. */
export interface WaitingForAnswer {
  waitingForAnswer: true;
  note: string;
}

/** Tools that move the work on to someone else: they wait for every answer the user owes. */
const NEXT_TASK = new Set(['hand_off']);

/**
 * The one layer every agent function call goes through before it runs (a
 * global interceptor, for `@nestjs/ai`'s `'ai'` calls only). Its rules, in
 * order:
 *
 *   1. Handed over: once this reply gave the task to a teammate, nothing
 *      else runs; the teammate does it.
 *   2. Answers first: while something this reply asked the user to approve
 *      is open, the work isn't handed on. What happens next depends on the
 *      answer, so the run waits for it, and the agent is told it then.
 *   3. Access: an app's function the agent hasn't been given becomes a
 *      request for it, which the user approves in the chat.
 *
 * A reply's calls go through one at a time: the model often asks for
 * several in one step, and a handoff racing a request for approval would
 * slip past rule 2.
 */
@Injectable()
export class ToolPermissions implements NestInterceptor {
  /** Per reply, the call before: the next one starts once it's done. */
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly rules: ToolRule[];

  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly access: AccessTools,
  ) {
    this.rules = [
      () => Promise.resolve(handedOver() ?? undefined),
      (call) => this.answersFirst(call),
      (call) => this.hasAccess(call),
    ];
  }

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const reply = replyContext.getStore();
    if (context.getType<AiContextType>() !== 'ai' || !reply)
      return next.handle();
    const ai = AiExecutionContext.create(context);
    const call: ToolCall = {
      tool: ai.getName() ?? '',
      toolCallId: ai.getContext().toolCallId,
      reply,
    };
    return from(
      this.inTurn(reply.messageId, async () => {
        for (const rule of this.rules) {
          const answer = await rule(call);
          if (answer !== undefined) return answer;
        }
        return lastValueFrom(next.handle(), { defaultValue: undefined });
      }),
    );
  }

  /** Runs `fn` after the reply's previous call has finished, however it ended. */
  private inTurn<T>(messageId: string, fn: () => Promise<T>): Promise<T> {
    const before = this.queues.get(messageId) ?? Promise.resolve();
    const mine = before.catch(() => undefined).then(fn);
    const tail = mine.catch(() => undefined);
    this.queues.set(messageId, tail);
    void tail.then(() => {
      if (this.queues.get(messageId) === tail) this.queues.delete(messageId);
    });
    return mine;
  }

  /** Rule 2: no handing on while the user still owes this reply an answer. */
  private async answersFirst({ tool, reply }: ToolCall) {
    if (!NEXT_TASK.has(tool)) return undefined;
    const asked = (await this.approvals.forMessage(reply.messageId)).filter(
      (a) => !a.autoApproved,
    );
    if (asked.length === 0) return undefined;
    const what = asked.map((a) => `"${a.title}"`).join(', ');
    const answer: WaitingForAnswer = {
      waitingForAnswer: true,
      note: `You've asked the user to approve ${what}, and what happens next depends on their answer. Don't hand this over now: end your reply, saying you're waiting for their answer. Once they answer you'll be told, and can hand it over then if it still makes sense.`,
    };
    return answer;
  }

  /** Rule 3: an app's function needs the user's grant, else it's asked for. */
  private async hasAccess({ tool, toolCallId, reply }: ToolCall) {
    if (!integrationOf(tool)) return undefined;
    if (await this.grants.allows(reply.userId, reply.agentId, tool))
      return undefined;
    return this.access.forTool(toolCallId, tool);
  }
}
