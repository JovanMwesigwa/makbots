import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { Prisma } from '../generated/prisma/client.js';
import { ApprovalMode, ApprovalStatus } from '../generated/prisma/enums.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import type { ReplyContext } from './reply-context.js';

/** What a tool waiting for approval answers the model, and what the chat shows (the tool part's output). */
export interface ApprovalOutput {
  approvalId: string;
  /** What's asked, e.g. "calendar_create_event", or "request_access" when a call needs access first. */
  action: string;
  /** What will be done, as stored (with the user's edit, or the times offered and the one picked). */
  input: unknown;
  status: 'pending' | 'approved' | 'denied' | 'expired';
  title: string;
  detail: string;
  /** What the action did, once approved and done. */
  result?: unknown;
  /** Why it couldn't be done, once approved. */
  error?: string;
  /** Why it was turned down. */
  reason?: string;
  /** Approved without asking: the user lets this agent act on its own. */
  auto?: true;
  /** Still waiting, and routine: the user can approve it and always allow the agent (decide's `alwaysAllow`). */
  routine?: true;
}

/**
 * What the user changed as they approved: an email's body, which of the
 * options offered, or fields of the action's input (a schedule's timetable).
 */
export interface ApprovalEdit {
  body?: string;
  choice?: string;
  input?: Record<string, unknown>;
}

/** A decision on an approval: approve or not, why not, the user's edit, and "always allow from now on". */
export type ApprovalDecision = {
  approved: boolean;
  reason?: string;
} & ApprovalEdit & {
    /** Approving, and letting the agent do routine actions without asking from now on. */
    alwaysAllow?: boolean;
  };

/** A settled approval, for the agent's follow-up. */
export interface SettledApproval {
  id: string;
  toolCallId: string;
  output: ApprovalOutput;
}

const STATUS = {
  PENDING: 'pending',
  APPROVED: 'approved',
  DENIED: 'denied',
  EXPIRED: 'expired',
} as const satisfies Record<ApprovalStatus, ApprovalOutput['status']>;

/** A stored approval request (ToolApproval). */
export type ApprovalRow = Prisma.ToolApprovalGetPayload<object>;
type Row = ApprovalRow;

/** What an approved action does, and who may approve it beyond the conversation's owner. */
type Action = {
  /** An organisation ability the approver must also have (OrganisationPolicy). */
  ability?: 'manageAgents';
  /**
   * Routine: done without asking when the user lets the agent act on its
   * own ("Always allow"). Off unless an action says so, so anything
   * sensitive (payments, transfers, access) or that needs the user's
   * input (picking a time, connecting an app) always asks.
   */
  routine?: boolean;
} & (
  | {
      /** A change to this database, in the transaction that marks it done. */
      execute(row: Row, tx: Prisma.TransactionClient): Promise<unknown>;
    }
  | {
      /**
       * A call to an outside service (Google), made outside any transaction
       * and then recorded. It must be safe to repeat: two settles racing, or
       * a crash before it's recorded, run it again. Unless `atMostOnce`.
       */
      external(row: Row): Promise<unknown>;
      /**
       * For what can't be made safe to repeat (sending an email): it's
       * claimed as done before the call, so it never runs twice. A crash in
       * the middle leaves it claimed and maybe not done, never done twice.
       */
      atMostOnce?: boolean;
    }
) & {
    /**
     * Applies the user's edit as they approve (the text they approved
     * instead, or the option they picked), before
     * it's done: the new input and what the user saw. Throw to refuse it.
     */
    edit?: (row: Row, edit: ApprovalEdit) => { input: unknown; detail: string };
  };

/**
 * Actions agents ask a person to approve before they happen. The agent's
 * tool records the request and answers "pending"; the conversation's user
 * approves or turns it down in the chat; the background run, which has been
 * waiting (Inngest `waitForEvent`), then does it, once, and the agent
 * carries on. Unanswered requests expire.
 */
@Injectable()
export class ApprovalsService {
  private readonly logger = new Logger(ApprovalsService.name);
  private readonly actions: Record<string, Action>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {
    this.actions = {
      remember: {
        ability: 'manageAgents',
        routine: true,
        execute: async (row, tx) => {
          const { note } = row.input as { note: string };
          const agent = await tx.agent.findUniqueOrThrow({
            where: { id: row.agentId },
            select: { memory: true },
          });
          const memory = [agent.memory.trim(), `- ${note.trim()}`]
            .filter(Boolean)
            .join('\n');
          await tx.agent.update({
            where: { id: row.agentId },
            data: { memory },
          });
          return { saved: note.trim() };
        },
      },
    };
  }

  /**
   * Adds what an integration's approved action does (calendar_create_event…),
   * called by the integration's module as it starts. It runs outside any
   * transaction, so it must be safe to repeat (see Action).
   */
  registerExternal(
    toolName: string,
    run: (row: ApprovalRow) => Promise<unknown>,
    {
      atMostOnce = false,
      edit,
      routine = false,
    }: {
      atMostOnce?: boolean;
      edit?: Action['edit'];
      /** Done without asking under "Always allow" (see Action). Never for anything sensitive. */
      routine?: boolean;
    } = {},
  ) {
    if (this.actions[toolName])
      throw new Error(
        `An approved action is already registered for ${toolName}`,
      );
    this.actions[toolName] = { external: run, atMostOnce, edit, routine };
  }

  /** Does the user let the agent act without asking (routine actions only)? */
  async alwaysAllows(userId: string, agentId: string): Promise<boolean> {
    const preference = await this.prisma.approvalPreference.findUnique({
      where: { userId_agentId: { userId, agentId } },
      select: { mode: true },
    });
    return preference?.mode === ApprovalMode.ALWAYS_ALLOW;
  }

  /**
   * The tools the user could approve, out of `names`: an agent isn't
   * offered an action its user couldn't approve (e.g. a member can't change
   * an agent's memory).
   */
  async usable(
    user: PublicUser,
    organisationId: string,
    names: string[],
  ): Promise<string[]> {
    const allowed = await Promise.all(
      names.map(async (name) => {
        const ability = this.actions[name]?.ability;
        return (
          !ability ||
          this.authorization.can(
            OrganisationPolicy,
            ability,
            user,
            organisationId,
          )
        );
      }),
    );
    return names.filter((_, i) => allowed[i]);
  }

  /**
   * Records a tool call's request for approval (once per call: a rerun step
   * gets the same one). If the user lets the agent act on its own and the
   * action is routine, it's approved and done right away instead, and the
   * tool answers with what it did.
   */
  async request(
    ctx: ReplyContext,
    call: {
      toolCallId: string;
      toolName: string;
      input: Prisma.InputJsonValue;
      title: string;
      detail: string;
    },
    /** Approve it at once: the caller has checked the user always allows this (e.g. a handover). */
    { autoApprove = false }: { autoApprove?: boolean } = {},
  ): Promise<ApprovalOutput> {
    const auto =
      autoApprove ||
      (this.actions[call.toolName]?.routine === true &&
        (await this.alwaysAllows(ctx.userId, ctx.agentId)));
    const row = await this.prisma.toolApproval.upsert({
      where: {
        messageId_toolCallId: {
          messageId: ctx.messageId,
          toolCallId: call.toolCallId,
        },
      },
      create: {
        organisationId: ctx.organisationId,
        agentId: ctx.agentId,
        conversationId: ctx.conversationId,
        messageId: ctx.messageId,
        requestedForId: ctx.userId,
        ...call,
        ...(auto && {
          status: ApprovalStatus.APPROVED,
          decidedById: ctx.userId,
          decidedAt: new Date(),
          autoApproved: true,
        }),
      },
      update: {},
    });
    // Done once, like an approval the user gave (a rerun finds it done).
    if (row.autoApproved && !row.executedAt)
      return this.output(await this.execute(row));
    return this.output(row);
  }

  /** The approvals a reply asked for. */
  forMessage(messageId: string) {
    return this.prisma.toolApproval.findMany({
      where: { messageId },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Are any of the reply's approvals still waiting for a decision? */
  async pending(messageId: string): Promise<boolean> {
    const count = await this.prisma.toolApproval.count({
      where: { messageId, status: ApprovalStatus.PENDING },
    });
    return count > 0;
  }

  /**
   * The user's decision. Only the person the agent asked may decide, and an
   * action that changes the organisation (e.g. the agent's memory) also
   * needs that ability. 409 once decided. Approving with `body` or
   * `choice` approves the user's edited text, or the option they picked,
   * instead (only actions that can be edited).
   */
  async decide(
    user: PublicUser,
    conversationId: string,
    approvalId: string,
    decision: ApprovalDecision,
  ): Promise<{
    approval: ApprovalOutput;
    messageId: string;
    toolCallId: string;
  }> {
    const row = await this.prisma.toolApproval.findFirst({
      where: { id: approvalId, conversationId, requestedForId: user.id },
    });
    if (!row) throw new NotFoundException('Approval not found');
    const action = this.actions[row.toolName];
    const ability = action?.ability;
    if (decision.approved && ability) {
      await this.authorization.authorize(
        OrganisationPolicy,
        ability,
        user,
        row.organisationId,
      );
    }
    if (decision.alwaysAllow && (!decision.approved || !action?.routine))
      throw new BadRequestException(
        "This always needs your approval, so it can't be always allowed.",
      );
    let edited: { input: Prisma.InputJsonValue; detail: string } | undefined;
    if (
      decision.body !== undefined ||
      decision.choice !== undefined ||
      decision.input !== undefined
    ) {
      if (!decision.approved || !action?.edit)
        throw new BadRequestException("This can't be edited.");
      try {
        const { input, detail } = action.edit(row, {
          body: decision.body,
          choice: decision.choice,
          input: decision.input,
        });
        edited = { input: input as Prisma.InputJsonValue, detail };
      } catch (error) {
        throw new BadRequestException(
          error instanceof Error ? error.message : String(error),
        );
      }
    }
    const { count } = await this.prisma.toolApproval.updateMany({
      where: { id: approvalId, status: ApprovalStatus.PENDING },
      data: {
        ...edited,
        status: decision.approved
          ? ApprovalStatus.APPROVED
          : ApprovalStatus.DENIED,
        decidedById: user.id,
        decidedAt: new Date(),
        reason: decision.reason ?? null,
      },
    });
    if (count === 0) throw new ConflictException('Already decided.');
    // From now on, the agent that asked does routine actions for this user without asking.
    if (decision.alwaysAllow)
      await this.prisma.approvalPreference.upsert({
        where: { userId_agentId: { userId: user.id, agentId: row.agentId } },
        create: {
          userId: user.id,
          agentId: row.agentId,
          mode: ApprovalMode.ALWAYS_ALLOW,
        },
        update: { mode: ApprovalMode.ALWAYS_ALLOW },
      });
    const decided = await this.prisma.toolApproval.findUniqueOrThrow({
      where: { id: approvalId },
    });
    return {
      approval: this.output(decided),
      messageId: row.messageId,
      toolCallId: row.toolCallId,
    };
  }

  /**
   * Settles a reply's approvals: does the approved actions (each once),
   * and, with `expire`, gives up on the ones nobody answered.
   */
  async settle(
    messageId: string,
    { expire }: { expire: boolean },
  ): Promise<SettledApproval[]> {
    if (expire) {
      await this.prisma.toolApproval.updateMany({
        where: { messageId, status: ApprovalStatus.PENDING },
        data: { status: ApprovalStatus.EXPIRED },
      });
    }
    const rows = await this.forMessage(messageId);
    const settled: SettledApproval[] = [];
    for (const row of rows) {
      const done =
        row.status === ApprovalStatus.APPROVED && !row.executedAt
          ? await this.execute(row)
          : row;
      settled.push({
        id: done.id,
        toolCallId: done.toolCallId,
        output: this.output(done),
      });
    }
    return settled;
  }

  /** Requests of a reply that won't be acted on (stopped, failed, written again) are dropped. */
  async expire(messageId: string): Promise<void> {
    await this.prisma.toolApproval.updateMany({
      where: { messageId, status: ApprovalStatus.PENDING },
      data: { status: ApprovalStatus.EXPIRED },
    });
  }

  /** What the tool answers and the chat shows; a routine request still waiting says so. */
  private output(row: Row): ApprovalOutput {
    return {
      ...outputOf(row),
      ...(row.status === ApprovalStatus.PENDING &&
        this.actions[row.toolName]?.routine && { routine: true as const }),
    };
  }

  /** Does the action, recording that it's done in the same transaction (so it happens once). */
  private async execute(row: Row): Promise<Row> {
    const action = this.actions[row.toolName];
    try {
      if (action && 'external' in action && action.atMostOnce) {
        const claimed = await this.prisma.toolApproval.updateMany({
          where: { id: row.id, executedAt: null },
          data: { executedAt: new Date() },
        });
        if (claimed.count === 0)
          return this.prisma.toolApproval.findUniqueOrThrow({
            where: { id: row.id },
          });
        const result = (await action.external(row)) ?? null;
        return this.prisma.toolApproval.update({
          where: { id: row.id },
          data: { result: result as Prisma.InputJsonValue },
        });
      }
      if (action && 'external' in action) {
        const result = (await action.external(row)) ?? null;
        await this.prisma.toolApproval.updateMany({
          where: { id: row.id, executedAt: null },
          data: {
            executedAt: new Date(),
            result: result as Prisma.InputJsonValue,
          },
        });
        return this.prisma.toolApproval.findUniqueOrThrow({
          where: { id: row.id },
        });
      }
      return await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.toolApproval.updateMany({
          where: { id: row.id, executedAt: null },
          data: { executedAt: new Date() },
        });
        if (claimed.count === 0) {
          return tx.toolApproval.findUniqueOrThrow({ where: { id: row.id } });
        }
        if (!action || !('execute' in action))
          throw new Error(`Unknown action: ${row.toolName}`);
        const result = (await action.execute(row, tx)) ?? null;
        return tx.toolApproval.update({
          where: { id: row.id },
          data: { result: result as Prisma.InputJsonValue },
        });
      });
    } catch (error) {
      this.logger.warn(`An approved action failed: ${String(error)}`);
      return this.prisma.toolApproval.update({
        where: { id: row.id },
        data: {
          executedAt: new Date(),
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
}

export function outputOf(row: Row): ApprovalOutput {
  return {
    approvalId: row.id,
    action: row.toolName,
    input: row.input,
    status: STATUS[row.status],
    title: row.title,
    detail: row.detail,
    ...(row.result !== null && { result: row.result }),
    ...(row.error && { error: row.error }),
    ...(row.reason && { reason: row.reason }),
    ...(row.autoApproved && { auto: true as const }),
  };
}
