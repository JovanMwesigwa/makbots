import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import type { TradingStrategy as StrategyRow } from '../generated/prisma/client.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import type { SaveStrategyDto } from './dto/save-strategy.dto.js';
import {
  MAX_BRIEF_LENGTH,
  rulesProblems,
  SESSION_ROLES,
  type SessionRole,
  type SessionRules,
} from './session-book.js';
import {
  STRATEGY_TEMPLATES,
  type StrategySetup,
} from './strategy-templates.js';

/** A strategy as the app shows it: one of ours (a template), or the user's own. */
export interface TradingStrategy extends StrategySetup {
  /** The template's key, or the user's own one's id. */
  id: string;
  own: boolean;
}

/** The most strategies a user keeps in an organisation. */
export const MAX_OWN_STRATEGIES = 50;

/**
 * Trading strategies: session setups to start in a group chat. Ours
 * (strategy-templates.ts), and the ones the user saved from their sessions.
 */
@Injectable()
export class TradingStrategiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  /** Ours, then the user's own, newest first. */
  async list(
    user: PublicUser,
    organisationId: string,
  ): Promise<TradingStrategy[]> {
    await this.member(user, organisationId);
    const own = await this.prisma.tradingStrategy.findMany({
      where: { userId: user.id, organisationId },
      orderBy: { createdAt: 'desc' },
    });
    return [
      ...STRATEGY_TEMPLATES.map(({ key, ...t }) => ({
        ...t,
        id: key,
        own: false,
      })),
      ...own.map(view),
    ];
  }

  async save(
    user: PublicUser,
    organisationId: string,
    dto: SaveStrategyDto,
  ): Promise<TradingStrategy> {
    await this.member(user, organisationId);
    const rules: SessionRules = {
      markets: [...new Set(dto.rules.markets.map((m) => m.trim()))].filter(
        Boolean,
      ),
      maxLeverage: dto.rules.maxLeverage,
      stopLossPercent: dto.rules.stopLossPercent,
      maxOpenPositions: dto.rules.maxOpenPositions,
      maxTradePercent: dto.rules.maxTradePercent,
      maxDrawdownPercent: dto.rules.maxDrawdownPercent,
      ...(dto.rules.riskLevel !== undefined && {
        riskLevel: dto.rules.riskLevel,
      }),
    };
    const problems = rulesProblems(rules);
    if (problems.length) throw new BadRequestException(problems.join(' '));
    const briefs: Partial<Record<SessionRole, string>> = {};
    for (const [role, text] of Object.entries(dto.briefs ?? {})) {
      if (!SESSION_ROLES.includes(role as SessionRole))
        throw new BadRequestException(
          'Briefs are by role: scout, analyst, risk or trader.',
        );
      if (typeof text !== 'string') continue;
      const brief = text.trim();
      if (brief.length > MAX_BRIEF_LENGTH)
        throw new BadRequestException(
          `Keep each role's description under ${MAX_BRIEF_LENGTH} characters.`,
        );
      if (brief) briefs[role as SessionRole] = brief;
    }
    const count = await this.prisma.tradingStrategy.count({
      where: { userId: user.id, organisationId },
    });
    if (count >= MAX_OWN_STRATEGIES)
      throw new BadRequestException(
        `You can keep ${MAX_OWN_STRATEGIES} strategies: delete one first.`,
      );
    const row = await this.prisma.tradingStrategy.create({
      data: {
        organisationId,
        userId: user.id,
        name: dto.name.trim(),
        summary: dto.summary?.trim() || null,
        budgetUsd: String(dto.budgetUsd),
        minutes: dto.minutes,
        rules: rules as object,
        briefs,
      },
    });
    return view(row);
  }

  async remove(user: PublicUser, organisationId: string, id: string) {
    await this.member(user, organisationId);
    const { count } = await this.prisma.tradingStrategy.deleteMany({
      where: { id, userId: user.id, organisationId },
    });
    if (!count) throw new NotFoundException('No such strategy.');
  }

  private member(user: PublicUser, organisationId: string) {
    return this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
  }
}

function view(row: StrategyRow): TradingStrategy {
  return {
    id: row.id,
    own: true,
    name: row.name,
    summary: row.summary ?? '',
    style: 'Yours',
    budgetUsd: Number(row.budgetUsd),
    minutes: row.minutes,
    rules: row.rules as unknown as SessionRules,
    briefs: row.briefs as Partial<Record<SessionRole, string>>,
  };
}
