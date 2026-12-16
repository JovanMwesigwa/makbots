import { Injectable, NotFoundException } from '@nestjs/common';
import type { PerpsRules } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { GrantsService } from '../grants/grants.service.js';
import type { PerpsRulesData } from './perps-rules.js';

/**
 * The rules each agent trades perpetuals by, per user and venue, set by
 * the user (in the app, or by approving the agent's proposal in a chat).
 * No row: the agent can't open positions.
 */
@Injectable()
export class PerpsRulesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly grants: GrantsService,
  ) {}

  /** The agents with access to the venue's app, and each one's rules (null: none yet). */
  async list(userId: string, integration: string, venue: string) {
    const grants = (await this.grants.list(userId)).filter(
      (g) => g.integration === integration,
    );
    const rows = await this.prisma.perpsRules.findMany({
      where: { userId, venue, agentId: { in: grants.map((g) => g.agentId) } },
    });
    return grants.map((g) => {
      const row = rows.find((r) => r.agentId === g.agentId);
      return {
        agentId: g.agentId,
        canTrade: g.permissions.includes('trade'),
        rules: row ? dataOf(row) : null,
      };
    });
  }

  async get(
    userId: string,
    agentId: string,
    venue: string,
  ): Promise<PerpsRulesData | null> {
    const row = await this.prisma.perpsRules.findUnique({
      where: { userId_agentId_venue: { userId, agentId, venue } },
    });
    return row ? dataOf(row) : null;
  }

  /** Sets an agent's rules (all of them); null removes them, which stops it opening positions. */
  async set(
    userId: string,
    agentId: string,
    venue: string,
    rules: PerpsRulesData | null,
  ): Promise<PerpsRulesData | null> {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organisation: { members: { some: { userId } } } },
      select: { id: true },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    if (!rules) {
      await this.prisma.perpsRules.deleteMany({
        where: { userId, agentId, venue },
      });
      return null;
    }
    const row = await this.prisma.perpsRules.upsert({
      where: { userId_agentId_venue: { userId, agentId, venue } },
      create: { userId, agentId, venue, ...rules },
      update: rules,
    });
    return dataOf(row);
  }

  /** Pauses (or resumes) new positions for every agent of the user's on the venue. */
  async pauseAll(userId: string, venue: string, paused: boolean) {
    const { count } = await this.prisma.perpsRules.updateMany({
      where: { userId, venue },
      data: { paused },
    });
    return { paused, agents: count };
  }
}

function dataOf(row: PerpsRules): PerpsRulesData {
  return {
    markets: row.markets,
    sides: row.sides as PerpsRulesData['sides'],
    marginMode: row.marginMode as PerpsRulesData['marginMode'],
    maxLeverage: row.maxLeverage,
    maxPositionUsd: row.maxPositionUsd,
    maxTotalUsd: row.maxTotalUsd,
    maxOpenPositions: row.maxOpenPositions,
    dailyLossUsd: row.dailyLossUsd,
    requireStopLoss: row.requireStopLoss,
    maxLossPerTradeUsd: row.maxLossPerTradeUsd,
    strategy: row.strategy,
    paused: row.paused,
    autonomy: row.autonomy === 'ask' ? 'ask' : 'autopilot',
  };
}
