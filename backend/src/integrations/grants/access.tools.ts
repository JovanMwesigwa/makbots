import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalStatus } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { handedByOf } from '../../tools/task.tools.js';
import { currentReply, handedOver } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import {
  type Integration,
  isConnected,
  providersOf,
  toolsFor,
  withRequired,
} from '../integration.js';
import {
  INTEGRATION_KEYS,
  integrationNamed,
  integrationOf,
} from '../registry.js';
import { GrantsService } from './grants.service.js';
import {
  findIntegrations,
  INTEGRATION_CATEGORIES,
} from './find-integrations.js';

/** A repeat request while the first is still waiting: no new card, the agent waits. */
export interface AlreadyAsked {
  alreadyAsked: true;
  approvalId: null;
  note: string;
}

/** What an access request stores, and what the approved action adds. */
export type AccessInput = {
  integration: string;
  /** The permissions to add (with the ones they need), none the agent has. */
  permissions: string[];
  /** Teammates who have that access already: the user can hand them the task instead. */
  alternatives?: { agentId: string; name: string }[];
  /** The teammate the user handed it to instead (decide's choice "handoff:<agentId>"). */
  handoffTo?: string;
};

/** How many teammates an access request offers instead. */
const MAX_ALTERNATIVES = 3;

/** What an access request handed to a teammate gives the run: who takes over, and the task. */
export type HandedOff = {
  agentId: string;
  name: string;
  fromAgentId: string;
  task: string;
  details: string[];
};

/**
 * Lets an agent ask for access it hasn't been given on the user's connected
 * accounts ("let me add events to your calendar"), instead of stopping at
 * "I can't". It only asks: the user approves in the chat, the permissions
 * are added to the agent's grant, and its follow-up has the new functions.
 */
@Injectable()
@Can.Anyone()
export class AccessTools implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'request_access',
      async (row) => {
        const input = row.input as unknown as AccessInput;
        const teammate = input.alternatives?.find(
          (a) => a.agentId === input.handoffTo,
        );
        // Handed to a teammate who has the access: they take the task over.
        if (teammate) {
          const [needs, why] = row.detail.split('\n');
          const app = integrationNamed(input.integration)?.name ?? 'the app';
          const handedOff: HandedOff = {
            agentId: teammate.agentId,
            name: teammate.name,
            fromAgentId: row.agentId,
            task: `Do what was just asked in the chat. It needs ${needs} on ${app}, which you have and the agent asked doesn't.`,
            details: why ? [why] : [],
          };
          return { handedOff };
        }
        const grant = await this.grants.extend(
          row.requestedForId,
          input.integration,
          row.agentId,
          input.permissions,
        );
        return {
          integration: input.integration,
          permissions: grant.permissions,
        };
      },
      {
        // "Ask <teammate> instead": one of the teammates offered.
        edit: (row, { choice }) => {
          const input = row.input as unknown as AccessInput;
          const id = choice?.startsWith('handoff:')
            ? choice.slice('handoff:'.length)
            : undefined;
          const teammate = input.alternatives?.find((a) => a.agentId === id);
          if (!teammate) throw new Error('Pick one of the teammates offered.');
          return {
            input: { ...input, handoffTo: teammate.agentId },
            detail: `${row.detail.split('\n')[0]}\nHanded to ${teammate.name}, who has access.`,
          };
        },
      },
    );
    // Approved by the chat once the user has connected the app there: the
    // agent gets what it asked for (refused if the app still isn't connected).
    this.approvals.registerExternal('request_connect', async (row) => {
      const { integration, permissions } = row.input as unknown as AccessInput;
      const grant = await this.grants.extend(
        row.requestedForId,
        integration,
        row.agentId,
        permissions,
      );
      return {
        integration,
        connected: true,
        permissions: grant.permissions,
      };
    });
  }

  @AgentFunction({
    name: 'find_integrations',
    description:
      'Looks up the apps there are for what the user asks (their wallets, dapps, email, calendar…), including ones you have no functions for yet: whether each is connected, what it covers (networks, tokens) and which permissions you have. Search by words ("solana", "swap", "send email") or a category, or neither to see every app. Call it before saying you can\'t do something or that a network, token or app isn\'t supported.',
    inputSchema: objectSchema<{ query?: string; category?: string }>(
      {
        query: {
          type: 'string',
          description: 'Words for what the user wants, e.g. "solana balance"',
          maxLength: 100,
        },
        category: {
          type: 'string',
          description: 'Only apps of this kind',
          enum: INTEGRATION_CATEGORIES,
        },
      },
      [],
    ),
  })
  async findIntegrations(input: { query?: string; category?: string }) {
    const done = handedOver();
    if (done) return done;
    const reply = currentReply();
    const state = await this.grants.accessState(reply.userId, reply.agentId);
    const found = findIntegrations(input, state);
    if (found.length) return { found };
    // Nothing matched the words: every app there is, so it can still tell.
    const all = findIntegrations({}, state);
    return {
      found: [],
      note: all.length
        ? 'No app matches that. These are all the apps there are; if none of them fits, say so.'
        : 'There are no apps to connect.',
      apps: all.map(({ integration, name, category, about, status }) => ({
        integration,
        name,
        category,
        ...(about ? { about } : {}),
        status,
      })),
    };
  }

  @AgentFunction({
    name: 'request_connect',
    description:
      'Asks the user to connect an app they haven\'t connected yet (e.g. Gmail), right here in the chat, and to let you use it. Use it when a request needs that app, saying why and which permissions you need. It answers "pending": once they\'ve connected it you will be told, and then you carry on with the request.',
    inputSchema: objectSchema<{
      integration: string;
      permissions: string[];
      reason: string;
    }>(
      {
        integration: {
          type: 'string',
          description: 'The app, e.g. "gmail"',
          enum: INTEGRATION_KEYS,
        },
        permissions: {
          type: 'array',
          description:
            'The permission keys you need (find_integrations lists them), e.g. ["send"]',
          items: { type: 'string', maxLength: 40 },
          minItems: 1,
          maxItems: 20,
        },
        reason: {
          type: 'string',
          description:
            'Why, finishing "<agent> needs access…", e.g. "to send the recap to Ana"',
          maxLength: 300,
        },
      },
      ['integration', 'permissions', 'reason'],
    ),
  })
  requestConnect(
    input: { integration: string; permissions: string[]; reason: string },
    ctx: AgentFunctionContext,
  ) {
    return this.ask(
      ctx.toolCallId,
      input.integration,
      input.permissions,
      input.reason.trim(),
    );
  }

  @AgentFunction({
    name: 'request_access',
    description:
      'Asks the user to give you permissions you don\'t have on an app they\'ve connected (e.g. adding events to their Google Calendar). Use it when a request needs one, saying why. It answers "pending": the access is given only once they approve, and you will be told the outcome; then carry on with the request.',
    inputSchema: objectSchema<{
      integration: string;
      permissions: string[];
      reason: string;
    }>(
      {
        integration: {
          type: 'string',
          description: 'The app, e.g. "google_calendar"',
          enum: INTEGRATION_KEYS,
        },
        permissions: {
          type: 'array',
          description:
            'The permission keys you need (find_integrations lists them), e.g. ["create"]',
          items: { type: 'string', maxLength: 40 },
          minItems: 1,
          maxItems: 20,
        },
        reason: {
          type: 'string',
          description:
            'Why, in a sentence the user reads, e.g. "To add the call with Ana you asked for"',
          maxLength: 300,
        },
      },
      ['integration', 'permissions', 'reason'],
    ),
  })
  requestAccess(
    input: { integration: string; permissions: string[]; reason: string },
    ctx: AgentFunctionContext,
  ) {
    return this.ask(
      ctx.toolCallId,
      input.integration,
      input.permissions,
      input.reason.trim(),
    );
  }

  /**
   * The agent called one of an app's functions without access to it (never
   * given, or taken away since): instead of failing, the call becomes a
   * request for the permission it needs, and once approved the agent
   * carries on and calls it again.
   */
  async forTool(toolCallId: string, tool: string) {
    const integration = integrationOf(tool);
    const permission = integration?.permissions.find((p) =>
      p.tools.includes(tool),
    );
    if (!integration || !permission) return { error: 'There is no such tool.' };
    const agent = await this.agentName();
    return this.ask(
      toolCallId,
      integration.key,
      [permission.key],
      `${agent} needs to ${permission.label.toLowerCase()} for what you asked.`,
    );
  }

  /** Asks the user for permissions the agent hasn't got (with the ones they need). */
  private async ask(
    toolCallId: string,
    key: string,
    permissions: readonly string[],
    reason: string,
  ) {
    const reply = currentReply();
    const done = handedOver();
    if (done) return done;
    const integration = integrationNamed(key);
    if (!integration) return { error: 'There is no such app.' };
    // Asked already and still waiting (models retry): no second card.
    const waiting = await this.alreadyAsked(
      reply.conversationId,
      integration,
      permissions,
    );
    if (waiting) return waiting;
    const open = (
      await this.grants.requestable(reply.userId, reply.agentId)
    ).find((r) => r.integration === integration.key);
    if (!open) {
      const connections = await this.prisma.connection.findMany({
        where: {
          userId: reply.userId,
          provider: { in: [...providersOf(integration)] },
        },
        select: { scopes: true },
      });
      if (connections.some((c) => isConnected(integration, c.scopes)))
        return {
          error: `You already have every permission on ${integration.name}.`,
        };
      return this.askToConnect(toolCallId, integration, permissions, reason);
    }
    const asked = withRequired(integration, permissions);
    if (!asked)
      return {
        error: `${integration.name}'s permissions are: ${integration.permissions.map((p) => p.key).join(', ')}.`,
      };
    const adding = open.missing.filter((p) => asked.includes(p.key));
    if (adding.length === 0)
      return { error: 'You already have those permissions.' };

    const alternatives = await this.teammatesWith(
      reply.userId,
      reply.organisationId,
      reply.agentId,
      toolsFor(
        integration,
        adding.map((p) => p.key),
      ),
    );
    const labels = adding.map((p) => p.label).join(', ');
    // Always allowed and a teammate has the access: handed to them straight
    // away, without asking (access itself is never given without asking).
    if (
      alternatives.length &&
      (await this.approvals.alwaysAllows(reply.userId, reply.agentId))
    ) {
      const [teammate] = alternatives;
      reply.handedTo = teammate.name;
      return this.approvals.request(
        reply,
        {
          toolCallId,
          toolName: 'request_access',
          input: {
            integration: integration.key,
            permissions: adding.map((p) => p.key),
            alternatives,
            handoffTo: teammate.agentId,
          },
          title: `Give ${await this.agentName()} access to ${integration.name}`,
          detail: [
            labels,
            `Why: ${reason}`,
            `Handed to ${teammate.name}, who has access.`,
          ].join('\n'),
        },
        { autoApprove: true },
      );
    }
    return this.approvals.request(reply, {
      toolCallId,
      toolName: 'request_access',
      input: {
        integration: integration.key,
        permissions: adding.map((p) => p.key),
        ...(alternatives.length && { alternatives }),
      },
      title: `Give ${await this.agentName()} access to ${integration.name}`,
      detail: [adding.map((p) => p.label).join(', '), `Why: ${reason}`].join(
        '\n',
      ),
    });
  }

  /**
   * The app isn't connected: the chat shows a card to connect it there and
   * then (request_connect). Connecting approves it, which gives the agent
   * the permissions; "Not now" turns it down.
   */
  private async askToConnect(
    toolCallId: string,
    integration: Integration,
    permissions: readonly string[],
    reason: string,
  ) {
    const asked = withRequired(integration, permissions);
    if (!asked)
      return {
        error: `${integration.name}'s permissions are: ${integration.permissions.map((p) => p.key).join(', ')}.`,
      };
    const labels = integration.permissions
      .filter((p) => asked.includes(p.key))
      .map((p) => p.label);
    return this.approvals.request(currentReply(), {
      toolCallId,
      toolName: 'request_connect',
      input: { integration: integration.key, permissions: asked },
      title: `Connect ${integration.name}`,
      detail: [labels.join(', '), `Why: ${reason}`].join('\n'),
    });
  }

  /**
   * An access or connect request for this app still waiting in the
   * conversation, covering what's asked now: the agent is told to wait for
   * it rather than asking again (the chat doesn't show this answer).
   */
  private async alreadyAsked(
    conversationId: string,
    integration: Integration,
    permissions: readonly string[],
  ): Promise<AlreadyAsked | null> {
    const asked = withRequired(integration, permissions) ?? [];
    const rows = await this.prisma.toolApproval.findMany({
      where: {
        conversationId,
        status: ApprovalStatus.PENDING,
        toolName: { in: ['request_access', 'request_connect'] },
        input: { path: ['integration'], equals: integration.key },
      },
      select: { id: true, title: true, input: true },
    });
    const covering = rows.find((r) => {
      const has = (r.input as { permissions?: unknown }).permissions;
      return Array.isArray(has) && asked.every((p) => has.includes(p));
    });
    if (!covering) return null;
    return {
      alreadyAsked: true,
      approvalId: null,
      note: `You've already asked the user for this ("${covering.title}") and they haven't answered yet. Don't ask again: say in a sentence that it's waiting for them above, and stop. You'll be told when they answer.`,
    };
  }

  /** Teammates of the agent who may already do all of these for the user. */
  private async teammatesWith(
    userId: string,
    organisationId: string,
    agentId: string,
    tools: string[],
  ): Promise<{ agentId: string; name: string }[]> {
    // Not the teammate who just handed it this task: it'd only come back.
    const handedBy = await handedByOf(this.prisma, currentReply().messageId);
    const teammates = await this.prisma.agent.findMany({
      where: {
        organisationId,
        id: { notIn: [agentId, ...(handedBy ? [handedBy] : [])] },
      },
      orderBy: { createdAt: 'asc' },
      select: { id: true, name: true },
    });
    const has = await this.grants.toolsForAgents(
      userId,
      teammates.map((t) => t.id),
    );
    return teammates
      .filter((t) => tools.every((tool) => has.get(t.id)?.includes(tool)))
      .slice(0, MAX_ALTERNATIVES)
      .map((t) => ({ agentId: t.id, name: t.name }));
  }

  private async agentName() {
    const agent = await this.prisma.agent.findUniqueOrThrow({
      where: { id: currentReply().agentId },
      select: { name: true },
    });
    return agent.name;
  }
}
