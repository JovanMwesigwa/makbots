import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { unitsDown } from '../amounts.js';
import { GrantsService } from '../grants/grants.service.js';
import { ToolInputError } from '../integration-tools.js';

/**
 * The most each agent may send in one payment from the user's wallet, set
 * in Settings (Spending). Every payment is checked here first; the agent's
 * key on the wallet is what lets it spend at all.
 */
@Injectable()
export class SpendingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly grants: GrantsService,
  ) {}

  /** The agents with access to the user's wallet, and each one's limit (null: none). */
  async list(userId: string, provider: string) {
    const grants = (await this.grants.list(userId)).filter(
      (g) => g.integration === provider,
    );
    const limits = await this.prisma.spendingLimit.findMany({
      where: {
        userId,
        provider,
        agentId: { in: grants.map((g) => g.agentId) },
      },
    });
    return grants.map((g) => ({
      agentId: g.agentId,
      canSend: g.permissions.includes('send'),
      limit: limits.find((l) => l.agentId === g.agentId)?.amount ?? null,
    }));
  }

  async limitOf(userId: string, agentId: string, provider: string) {
    const row = await this.prisma.spendingLimit.findUnique({
      where: { userId_agentId_provider: { userId, agentId, provider } },
    });
    return row?.amount ?? null;
  }

  /** Sets an agent's limit; null removes it. */
  async setLimit(
    userId: string,
    agentId: string,
    provider: string,
    amount: string | null,
  ): Promise<{ limit: string | null }> {
    const agent = await this.prisma.agent.findFirst({
      where: { id: agentId, organisation: { members: { some: { userId } } } },
      select: { id: true },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    if (!amount) {
      await this.prisma.spendingLimit.deleteMany({
        where: { userId, agentId, provider },
      });
      return { limit: null };
    }
    await this.prisma.spendingLimit.upsert({
      where: { userId_agentId_provider: { userId, agentId, provider } },
      create: { userId, agentId, provider, amount },
      update: { amount },
    });
    return { limit: amount };
  }

  /** Over the agent's limit: refused, in words for the agent. */
  async check(
    userId: string,
    agentId: string,
    provider: string,
    token: { symbol: string; decimals: number },
    units: bigint,
  ) {
    const limit = await this.limitOf(userId, agentId, provider);
    if (limit && units > unitsDown(limit, token.decimals))
      throw new ToolInputError(
        `That's over your spending limit of ${limit} ${token.symbol} a payment. Nothing was sent. The user can change it: show them altana_show_limits.`,
      );
  }
}
