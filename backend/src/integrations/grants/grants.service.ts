import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  isConnected,
  permissionsOf,
  providersOf,
  toolsFor,
  toolsOf,
  withRequired,
} from '../integration.js';
import { providerConfigured } from '../connections/connections.service.js';
import { INTEGRATIONS, integrationNamed } from '../registry.js';
import type { AccessState } from './find-integrations.js';

/** One agent's access to the user's account for one integration. */
export interface GrantInfo {
  integration: string;
  agentId: string;
  /** What it may do, e.g. ["view", "create"] (the integration's permission keys). */
  permissions: string[];
  /** The agent functions those allow. */
  tools: string[];
}

/** Permissions an agent hasn't got on one of the user's connected accounts. */
export interface Requestable {
  integration: string;
  name: string;
  missing: { key: string; label: string }[];
}

/** An app the user hasn't connected yet (or not with what it needs), that an agent can ask them to connect. */
export interface Connectable {
  integration: string;
  name: string;
  permissions: { key: string; label: string }[];
}

/**
 * Which agents may use a person's connection, and how much (ConnectionGrant).
 * Only the connection's owner grants, for their own account; an agent with
 * no grant can't touch it, whatever its tools say. Checked when a reply
 * offers the agent its tools, and again when an approved action runs.
 */
@Injectable()
export class GrantsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The user's grants, across their connections. */
  async list(userId: string): Promise<GrantInfo[]> {
    const rows = await this.prisma.connectionGrant.findMany({
      where: { connection: { userId } },
      orderBy: { createdAt: 'asc' },
    });
    // An app on more than one account (Relay, on either wallet) keeps a
    // grant on each: one grant here, what any of them allows.
    const merged = new Map<
      string,
      { row: (typeof rows)[number]; tools: Set<string> }
    >();
    for (const row of rows) {
      const key = `${row.integration}:${row.agentId}`;
      const found = merged.get(key);
      if (found) row.tools.forEach((t) => found.tools.add(t));
      else merged.set(key, { row, tools: new Set(row.tools) });
    }
    return [...merged.values()].map(({ row, tools }) => {
      const integration = integrationNamed(row.integration);
      return {
        integration: row.integration,
        agentId: row.agentId,
        permissions: integration ? permissionsOf(integration, [...tools]) : [],
        tools: [...tools],
      };
    });
  }

  /**
   * Sets what an agent may do with the user's account: its permissions
   * (the ones they need are added: moving an event needs seeing it), or none
   * to take its access away. The user must have connected the account, and
   * be in the agent's organisation (404 otherwise, as for an agent that
   * doesn't exist).
   */
  async set(
    userId: string,
    key: string,
    agentId: string,
    asked: readonly string[],
  ): Promise<GrantInfo> {
    const integration = integrationNamed(key);
    if (!integration) throw new NotFoundException('No such integration');
    const permissions = withRequired(integration, asked);
    if (!permissions)
      throw new BadRequestException(
        `${integration.name}'s permissions are: ${integration.permissions.map((p) => p.key).join(', ')}.`,
      );
    const agent = await this.prisma.agent.findFirst({
      where: {
        id: agentId,
        organisation: { members: { some: { userId } } },
      },
      select: { id: true },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    // Every account it goes through that's connected (Relay: either wallet).
    const connections = (
      await this.prisma.connection.findMany({
        where: { userId, provider: { in: [...providersOf(integration)] } },
        select: { id: true, scopes: true },
      })
    ).filter((c) => isConnected(integration, c.scopes));
    if (!connections.length)
      throw new ConflictException(
        `Connect ${integration.name} before giving agents access to it.`,
      );

    if (permissions.length === 0) {
      await this.prisma.connectionGrant.deleteMany({
        where: {
          connectionId: { in: connections.map((c) => c.id) },
          agentId,
          integration: key,
        },
      });
      return { integration: key, agentId, permissions: [], tools: [] };
    }
    const tools = toolsFor(integration, permissions);
    for (const connection of connections)
      await this.prisma.connectionGrant.upsert({
        where: {
          connectionId_agentId_integration: {
            connectionId: connection.id,
            agentId,
            integration: key,
          },
        },
        create: {
          connectionId: connection.id,
          agentId,
          integration: key,
          tools,
        },
        update: { tools },
      });
    return { integration: key, agentId, permissions, tools };
  }

  /**
   * The integration functions the agent may call for the user: what they've
   * granted it, on accounts they still have connected. Functions an
   * integration no longer has are dropped.
   */
  async toolsFor(userId: string, agentId: string): Promise<string[]> {
    return (await this.toolsForAgents(userId, [agentId])).get(agentId) ?? [];
  }

  /** toolsFor for several agents at once (one query): agent id → its functions. */
  async toolsForAgents(
    userId: string,
    agentIds: string[],
  ): Promise<Map<string, string[]>> {
    const rows = agentIds.length
      ? await this.prisma.connectionGrant.findMany({
          where: { agentId: { in: agentIds }, connection: { userId } },
          select: {
            agentId: true,
            integration: true,
            tools: true,
            connection: { select: { scopes: true } },
          },
        })
      : [];
    const allowed = new Map(agentIds.map((id) => [id, new Set<string>()]));
    for (const row of rows) {
      const integration = INTEGRATIONS.find((i) => i.key === row.integration);
      // Granted, on an account that (still) gives what the app needs.
      if (!integration || !isConnected(integration, row.connection.scopes))
        continue;
      for (const tool of row.tools)
        if (toolsOf(integration).includes(tool))
          allowed.get(row.agentId)?.add(tool);
    }
    return new Map([...allowed].map(([id, tools]) => [id, [...tools]]));
  }

  /**
   * Where the agent stands on every app for this user (find_integrations):
   * the functions it has, the apps connected, and those it could ask the
   * user to connect.
   */
  async accessState(userId: string, agentId: string): Promise<AccessState> {
    const [granted, connectable, connections] = await Promise.all([
      this.toolsFor(userId, agentId),
      this.connectable(userId),
      this.prisma.connection.findMany({
        where: { userId },
        select: { provider: true, scopes: true },
      }),
    ]);
    return {
      granted,
      connected: INTEGRATIONS.filter((i) =>
        connections.some(
          (c) =>
            providersOf(i).includes(c.provider) && isConnected(i, c.scopes),
        ),
      ).map((i) => i.key),
      connectable: connectable.map((c) => c.integration),
    };
  }

  /**
   * The apps the user could connect: none of their accounts gives what
   * they need yet (request_connect, from the chat).
   */
  async connectable(userId: string): Promise<Connectable[]> {
    const connections = await this.prisma.connection.findMany({
      where: { userId },
      select: { provider: true, scopes: true },
    });
    return INTEGRATIONS.filter((integration) => {
      // Not offered when this server can't connect it (no app keys).
      if (!providersOf(integration).some(providerConfigured)) return false;
      return !connections.some(
        (c) =>
          providersOf(integration).includes(c.provider) &&
          isConnected(integration, c.scopes),
      );
    }).map((integration) => ({
      integration: integration.key,
      name: integration.name,
      permissions: integration.permissions.map(({ key, label }) => ({
        key,
        label,
      })),
    }));
  }

  /**
   * What the agent could still ask the user for: on each account the user
   * has connected, the permissions it hasn't been given (request_access).
   */
  async requestable(userId: string, agentId: string): Promise<Requestable[]> {
    const connections = await this.prisma.connection.findMany({
      where: { userId },
      select: {
        provider: true,
        scopes: true,
        grants: {
          where: { agentId },
          select: { integration: true, tools: true },
        },
      },
    });
    const out: Requestable[] = [];
    for (const integration of INTEGRATIONS) {
      const mine = connections.filter(
        (c) =>
          providersOf(integration).includes(c.provider) &&
          isConnected(integration, c.scopes),
      );
      if (!mine.length) continue;
      const tools = mine.flatMap(
        (c) =>
          c.grants.find((g) => g.integration === integration.key)?.tools ?? [],
      );
      const has = permissionsOf(integration, tools);
      const missing = integration.permissions.filter(
        (p) => !has.includes(p.key),
      );
      if (missing.length)
        out.push({
          integration: integration.key,
          name: integration.name,
          missing: missing.map(({ key, label }) => ({ key, label })),
        });
    }
    return out;
  }

  /**
   * Adds permissions to what the agent already has (an approved
   * request_access). Adding what it has changes nothing, so it's safe to repeat.
   */
  async extend(
    userId: string,
    key: string,
    agentId: string,
    adding: readonly string[],
  ): Promise<GrantInfo> {
    const current =
      (await this.list(userId)).find(
        (g) => g.integration === key && g.agentId === agentId,
      )?.permissions ?? [];
    return this.set(userId, key, agentId, [
      ...new Set([...current, ...adding]),
    ]);
  }

  /**
   * What the agent may do on the user's connected apps, in words: e.g.
   * "Google Calendar: See events, Add events" (for its teammates to know
   * who to hand a task to).
   */
  async abilities(
    userId: string,
    agentIds: string[],
  ): Promise<Map<string, string[]>> {
    const tools = await this.toolsForAgents(userId, agentIds);
    return new Map(
      agentIds.map((id) => [
        id,
        INTEGRATIONS.flatMap((integration) => {
          const has = permissionsOf(integration, tools.get(id) ?? []);
          const labels = integration.permissions
            .filter((p) => has.includes(p.key))
            .map((p) => p.label);
          return labels.length
            ? [`${integration.name}: ${labels.join(', ')}`]
            : [];
        }),
      ]),
    );
  }

  /** May the agent call this function for the user right now? */
  async allows(userId: string, agentId: string, tool: string) {
    return (await this.toolsFor(userId, agentId)).includes(tool);
  }

  /**
   * Of these integrations, the ones through which the agent may use a tool
   * several integrations share (prediction_* across Polymarket, Limitless…):
   * its grant for that integration includes the tool.
   */
  async integrationsAllowing(
    userId: string,
    agentId: string,
    tool: string,
    integrations: string[],
  ): Promise<string[]> {
    const rows = await this.prisma.connectionGrant.findMany({
      where: {
        agentId,
        integration: { in: integrations },
        connection: { userId },
      },
      select: { integration: true, tools: true },
    });
    return integrations.filter((key) => {
      const integration = integrationNamed(key);
      return (
        integration &&
        toolsOf(integration).includes(tool) &&
        rows.some((r) => r.integration === key && r.tools.includes(tool))
      );
    });
  }
}
