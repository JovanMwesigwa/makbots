import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { ChatService } from '../conversations/chat.service.js';
import {
  Prisma,
  type SessionTrade,
  type TradingSession,
} from '../generated/prisma/client.js';
import {
  dexOf,
  priceText,
  priceWords,
  usd,
} from '../integrations/hyperliquid/hyperliquid-markets.js';
import { summarize } from '../integrations/hyperliquid/hyperliquid-candles.js';
import { Hyperliquid } from '../integrations/hyperliquid/hyperliquid.service.js';
import { paperExit, pnl } from '../integrations/hyperliquid/perps-strategy.js';
import { PerpsWatcher } from '../integrations/hyperliquid/perps-watch.js';
import {
  IntegrationApiError,
  ToolInputError,
} from '../integrations/integration-tools.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { isTimeZone } from '../schedules/schedule-timing.js';
import { TradeOrdersService } from '../trading/trade-orders.service.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import {
  MAX_BRIEF_LENGTH,
  MAX_BUDGET_USD,
  MAX_SESSION_MARKETS,
  SCOUT_MIN_VOLUME_USD,
  notableMarkets,
  moveStrength,
  moveWords,
  MAX_SESSION_HOURS,
  ROLE_BRIEFS,
  MIN_BUDGET_USD,
  MIN_SESSION_MINUTES,
  ROLE_NAMES,
  SESSION_ROLES,
  bookOf,
  drawdownHit,
  openProblems,
  paperFee,
  paperFill,
  riskProblems,
  rulesProblems,
  stopFor,
  trailedStop,
  type Book,
  type MarketRead,
  type BookTrade,
  type SessionMode,
  type SessionRole,
  type SessionRules,
} from './session-book.js';
import { MarketTape } from './market-tape.js';
import { JUST_ENDED_MS } from './session-scope.js';
import {
  SESSION_RETRY_MS,
  SessionQueue,
  nextSessionTick,
} from './session-queue.js';

/** Equity is kept for the chart at most this often. */
const SNAPSHOT_MS = 60_000;
/** A proposed trade waits this long for review (the price moves on). */
const PROPOSAL_TTL_MS = 10 * 60_000;
/** A proposal not reviewed this long, with the chat quiet: the reviewer is reminded. */
const NUDGE_AFTER_MS = 45_000;
/** How long deleting a session waits for a reply in progress to stop. */
const QUIET_WAIT_MS = 8_000;
/** The scout's lookout scans Hyperliquid this often. */
const SPOT_EVERY_MS = 2 * 60_000;
/** A market spotted once isn't brought up again for this long. */
const SPOT_AGAIN_MS = 4 * 60 * 60_000;
/** A market raised for moving now isn't raised again for this long. */
const MOVE_AGAIN_MS = 30 * 60_000;
/** Spotted keys for moves now: "move:ETH" (the rest are a day's notable markets). */
const MOVE_KEY = 'move:';
/** Markets told the scout at one wake-up, at most. */
const SPOTS_PER_WAKE = 3;
/** Watches set at once, at most. */
const MAX_WATCHES = 6;
/** The team is woken at most this often an hour (each wake-up is a few agent replies, on the user's model). */
export const WAKES_PER_HOUR = 20;

/** How long a session may go quiet before the team checks in anyway: longer sessions, calmer check-ins. */
export const quietMinutesFor = (minutes: number) =>
  Math.min(20, Math.max(5, Math.round(minutes / 12)));

/** "fern" → "Fern". */
const nameOf = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);
const num = (text: string | null | undefined) =>
  text === null || text === undefined ? undefined : Number(text);
const money = (n: number) => String(Math.round(n * 100) / 100);
const signed = (n: number) => `${n >= 0 ? '+' : '-'}${usd(Math.abs(n))}`;

/** What starting a session asks for. */
export interface StartSession {
  /** The group chat it runs in. */
  teamChatId: string;
  mode: SessionMode;
  budgetUsd: number;
  /** How long it runs, in minutes. */
  minutes: number;
  rules: SessionRules;
  roles: Record<string, SessionRole>;
  /** What each member is there to do, in the user's words. */
  briefs?: Record<string, string>;
  timeZone: string;
}

/** What changing a running session asks for (each part optional). */
/**
 * A live session waiting for its money (the `funding` column): the user's
 * Hyperliquid account hadn't enough free, so the trader asked for USDC on
 * Base, watches the Privy wallet for it, moves it to Hyperliquid itself
 * (starting the session was the go-ahead), and starts trading once it's
 * credited.
 */
export interface Funding {
  /** waiting: for USDC on Base; depositing: sending it; crediting: on its way to Hyperliquid; done: trading. */
  stage: 'waiting' | 'depositing' | 'crediting' | 'done';
  /** The Privy wallet, on Base (also the Hyperliquid account). */
  address: string;
  /** What's asked for and moved: the shortfall, plus Circle's fee and a little room. */
  amountUsd: number;
  /** How long it trades, from when it starts. */
  minutes: number;
  since: string;
  depositedAt?: string;
  link?: string;
  tries: number;
  error?: string;
}

/** How long a live session waits for its USDC on Base. */
export const FUNDING_WAIT_MINUTES = 30;
/** And then for Hyperliquid to credit the deposit (Circle's Fast Transfer is about 20 seconds). */
const CREDIT_WAIT_MINUTES = 15;
/** Asked for over the shortfall: Circle's fee, and a little room. */
const FUNDING_BUFFER_USD = 1;
/** Failed deposits before it gives up. */
const FUNDING_TRIES = 3;

export interface UpdateSession {
  rules?: SessionRules;
  /** The whole crew as it should be now, by agent id. */
  roles?: Record<string, SessionRole>;
  /** By agent id: its words ("" for its role's own). */
  briefs?: Record<string, string>;
  /** How long it runs, from its start, in minutes. */
  minutes?: number;
}

/** A trade the agents ask for (session_open_position). */
export interface OpenTrade {
  market: string;
  side: 'long' | 'short';
  marginUsd: number;
  leverage: number;
  stopLoss?: number;
  takeProfit?: number;
  reason?: string;
}

const AGENT = { select: { id: true, name: true, role: true, avatar: true } };

const bookTrade = (t: SessionTrade): BookTrade => ({
  market: t.market,
  side: t.side as 'long' | 'short',
  status: t.status as 'open' | 'closed',
  size: Number(t.size),
  entryPrice: Number(t.entryPrice),
  leverage: t.leverage,
  marginUsd: Number(t.marginUsd),
  feesUsd: Number(t.feesUsd),
  pnlUsd: num(t.pnlUsd),
});

/**
 * Trading sessions (schema: TradingSession): a group chat's agents trading
 * Hyperliquid perps on their own from a budget, on paper or live, until the
 * session ends. Code runs it (a check every 15 s, SessionQueue): paper
 * stops and take profits, the loss limit, the end time, and every few
 * minutes a round, where the agents are asked in turn (analysts, risk,
 * traders) and trade with the session's tools (session.tools.ts). Every
 * trade is held to the session's limits here, whatever an agent asks.
 */
/** What changed between two sets of limits, in words for the chat. */
export function ruleChanges(was: SessionRules, now: SessionRules): string[] {
  const changes: string[] = [];
  const of = (label: string, a: string, b: string) => {
    if (a !== b) changes.push(`${label}: ${a} → ${b}`);
  };
  of(
    'markets',
    was.markets.join(', ') || 'scout picks',
    now.markets.join(', ') || 'scout picks',
  );
  of('leverage, at most', `${was.maxLeverage}x`, `${now.maxLeverage}x`);
  of(
    'stop loss',
    `${was.stopLossPercent}% of margin`,
    `${now.stopLossPercent}% of margin`,
  );
  of('open at once', `${was.maxOpenPositions}`, `${now.maxOpenPositions}`);
  of(
    'per trade, at most',
    `${was.maxTradePercent}%`,
    `${now.maxTradePercent}%`,
  );
  of(
    'ends if down',
    `${was.maxDrawdownPercent}%`,
    `${now.maxDrawdownPercent}%`,
  );
  of(
    'risk level',
    was.riskLevel === undefined ? 'off' : `${was.riskLevel}%`,
    now.riskLevel === undefined ? 'off' : `${now.riskLevel}%`,
  );
  return changes;
}

@Injectable()
export class TradingSessionsService {
  private readonly logger = new Logger(TradingSessionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly hyperliquid: Hyperliquid,
    private readonly watcher: PerpsWatcher,
    private readonly orders: TradeOrdersService,
    private readonly chat: ChatService,
    private readonly users: UsersService,
    private readonly queue: SessionQueue,
    private readonly tape: MarketTape,
  ) {}

  // ---------- Starting and stopping (the group chat's panel) ----------

  /** The group chat's latest session, with its figures, trades and chart; null if it has none. */
  async current(user: PublicUser, organisationId: string, teamChatId: string) {
    const group = await this.group(user, organisationId, teamChatId);
    const session = await this.prisma.tradingSession.findFirst({
      where: { conversationId: group.conversationId, userId: user.id },
      orderBy: { startedAt: 'desc' },
    });
    return session ? this.view(session) : null;
  }

  /** One of the user's sessions, as the panel shows it (a past one, from the group's list). */
  async one(user: PublicUser, organisationId: string, sessionId: string) {
    return this.view(await this.owned(user, organisationId, sessionId));
  }

  /** The group chat's past sessions, newest first. */
  async history(user: PublicUser, organisationId: string, teamChatId: string) {
    const group = await this.group(user, organisationId, teamChatId);
    const rows = await this.prisma.tradingSession.findMany({
      where: { conversationId: group.conversationId, userId: user.id },
      orderBy: { startedAt: 'desc' },
      take: 50,
    });
    return rows.map((s) => ({
      id: s.id,
      mode: s.mode,
      status: s.status,
      budgetUsd: Number(s.budgetUsd),
      startedAt: s.startedAt.toISOString(),
      endedAt: s.endedAt?.toISOString() ?? null,
      endReason: s.endReason,
      result: s.result as Book | null,
    }));
  }

  /** Starts a session in the user's group chat, and its first round. */
  async start(user: PublicUser, organisationId: string, dto: StartSession) {
    const group = await this.group(user, organisationId, dto.teamChatId);
    if (!isTimeZone(dto.timeZone))
      throw new BadRequestException("That time zone isn't one we know.");
    if (dto.budgetUsd < MIN_BUDGET_USD || dto.budgetUsd > MAX_BUDGET_USD)
      throw new BadRequestException(
        `Put up from $${MIN_BUDGET_USD} to $${MAX_BUDGET_USD.toLocaleString('en-US')}.`,
      );
    if (
      dto.minutes < MIN_SESSION_MINUTES ||
      dto.minutes > MAX_SESSION_HOURS * 60
    )
      throw new BadRequestException(
        `A session runs from ${MIN_SESSION_MINUTES} minutes to ${MAX_SESSION_HOURS} hours.`,
      );
    const problems = rulesProblems(dto.rules);
    if (problems.length) throw new BadRequestException(problems.join(' '));
    const roles = Object.entries(dto.roles);
    if (roles.some(([id]) => !group.agentIds.includes(id)))
      throw new BadRequestException('Every agent in it must be in the group.');
    if (roles.some(([, role]) => !SESSION_ROLES.includes(role)))
      throw new BadRequestException(
        'Each agent is a scout, analyst, risk manager or trader.',
      );
    if (!roles.some(([, role]) => role === 'trader'))
      throw new BadRequestException('Give at least one agent the trader role.');
    if (
      !dto.rules.markets.length &&
      !roles.some(([, role]) => role === 'scout')
    )
      throw new BadRequestException(
        'Pick at least one market, or give an agent the scout role to pick them.',
      );
    const briefs: Record<string, string> = {};
    for (const [id, text] of Object.entries(dto.briefs ?? {})) {
      if (!dto.roles[id] || typeof text !== 'string') continue;
      const brief = text.trim();
      if (brief.length > MAX_BRIEF_LENGTH)
        throw new BadRequestException(
          `Keep each role's description under ${MAX_BRIEF_LENGTH} characters.`,
        );
      if (brief) briefs[id] = brief;
    }
    const running = await this.prisma.tradingSession.findFirst({
      where: {
        conversationId: group.conversationId,
        status: { in: ['funding', 'running', 'paused', 'ending'] },
      },
    });
    if (running)
      throw new ConflictException(
        'A session is already running here: stop it first.',
      );

    const markets = await this.realMarkets(
      dto.rules.markets,
      dto.rules.maxLeverage,
    );
    // Live: the money must be free on Hyperliquid. When it isn't, the
    // session waits for it: USDC on Base, which the trader moves over.
    const now = new Date();
    let funding: Funding | null = null;
    let wallet: { usdc: number; address: string } | null = null;
    let free = 0;
    if (dto.mode === 'live') {
      free = (
        await this.freeOnHyperliquid(user.id).catch((error: unknown) => {
          throw new BadRequestException(
            error instanceof Error ? error.message : String(error),
          );
        })
      ).free;
      if (free < dto.budgetUsd) {
        wallet = await this.hyperliquid
          .walletUsdc(user.id, 'base')
          .catch((error: unknown) => {
            throw new BadRequestException(
              error instanceof Error ? error.message : String(error),
            );
          });
        funding = {
          stage: 'waiting',
          address: wallet.address,
          amountUsd: Math.ceil(dto.budgetUsd - free + FUNDING_BUFFER_USD),
          minutes: dto.minutes,
          since: now.toISOString(),
          tries: 0,
        };
      }
    }

    const session = await this.prisma.tradingSession.create({
      data: {
        organisationId,
        userId: user.id,
        conversationId: group.conversationId,
        mode: dto.mode,
        budgetUsd: money(dto.budgetUsd),
        rules: { ...dto.rules, markets } as object,
        roles: dto.roles,
        briefs,
        roundMinutes: quietMinutesFor(dto.minutes),
        timeZone: dto.timeZone,
        startedAt: now,
        endsAt: new Date(now.getTime() + dto.minutes * 60_000),
        nextRoundAt: now,
        ...(funding && { status: 'funding', funding: funding as object }),
      },
    });
    if (funding && wallet) {
      const short = funding.amountUsd - wallet.usdc;
      await this.announce(
        session,
        short > 0
          ? `**Live session: waiting for USDC.** To trade with ${usd(dto.budgetUsd)}, your Hyperliquid account needs ${usd(dto.budgetUsd)} free, and it has ${usd(free)}. Send **${+short.toFixed(2)} USDC on Base** to your wallet${wallet.usdc > 0 ? ` (it has ${+wallet.usdc.toFixed(2)} there)` : ''}:\n\n\`${funding.address}\`\n\nI'm watching for it. Once it's there I'll move ${funding.amountUsd} USDC to Hyperliquid myself and we start trading. I'll wait ${FUNDING_WAIT_MINUTES} minutes; stop the session to cancel.`
          : `**Live session: funding it.** Your Hyperliquid account has ${usd(free)} free for ${usd(dto.budgetUsd)}, so I'm moving ${funding.amountUsd} USDC from your wallet on Base to Hyperliquid, then we start trading.`,
      );
      await this.tick(session.id);
    } else await this.begin(session);
    await this.queue.plan({ sessionId: session.id, at: nextSessionTick() });
    return this.view(
      await this.prisma.tradingSession.findUniqueOrThrow({
        where: { id: session.id },
      }),
    );
  }

  /** Markets as Hyperliquid names them ("btc" → "BTC"), each one real and able to take the leverage. */
  private async realMarkets(names: string[], maxLeverage: number) {
    const markets: string[] = [];
    for (const name of names) {
      try {
        const market = await this.hyperliquid.market(name);
        if (maxLeverage > market.maxLeverage)
          throw new BadRequestException(
            `${market.name} trades at ${market.maxLeverage}x at most: lower the leverage.`,
          );
        if (!markets.includes(market.name)) markets.push(market.name);
      } catch (error) {
        if (error instanceof ToolInputError)
          throw new BadRequestException(error.message);
        // Hyperliquid unreachable or failing: said so, not "Internal server error".
        if (error instanceof IntegrationApiError)
          throw error.status >= 500
            ? new ServiceUnavailableException(
                "Couldn't reach Hyperliquid right now: try again in a moment.",
              )
            : new BadRequestException(error.message);
        throw error;
      }
    }
    return markets;
  }

  /**
   * The user changes a running session: its limits and risk level, each
   * agent's words, how long it runs. It holds from the next trade (open
   * ones keep their stops); the chat is told what changed, and the crew
   * is woken to adjust.
   */
  async update(
    user: PublicUser,
    organisationId: string,
    sessionId: string,
    dto: UpdateSession,
  ) {
    const session = await this.owned(user, organisationId, sessionId);
    if (session.status !== 'running')
      throw new ConflictException('Only a running session can be changed.');
    const was = session.roles as Record<string, SessionRole>;
    const before = session.rules as unknown as SessionRules;
    const changes: string[] = [];
    const data: Prisma.TradingSessionUpdateInput = {};

    // The crew: who's in it and in which seat, from the group's agents.
    let roles = was;
    if (dto.roles) {
      const next = Object.entries(dto.roles);
      const group = await this.prisma.teamChat.findFirst({
        where: { conversationId: session.conversationId },
        select: { agentIds: true },
      });
      if (next.some(([id]) => !group?.agentIds.includes(id)))
        throw new BadRequestException(
          'Every agent in it must be in the group.',
        );
      if (next.some(([, role]) => !SESSION_ROLES.includes(role)))
        throw new BadRequestException(
          'Each agent is a scout, analyst, risk manager or trader.',
        );
      if (!next.some(([, role]) => role === 'trader'))
        throw new BadRequestException(
          'Give at least one agent the trader role.',
        );
      const ids = [
        ...new Set([...Object.keys(was), ...Object.keys(dto.roles)]),
      ];
      const names = new Map(
        (
          await this.prisma.agent.findMany({
            where: { id: { in: ids } },
            select: { id: true, name: true },
          })
        ).map((a) => [a.id, a.name]),
      );
      for (const id of ids) {
        const from = was[id];
        const to = dto.roles[id];
        if (from === to) continue;
        const who = `@${names.get(id) ?? 'an agent'}`;
        changes.push(
          !from
            ? `${who} joins as ${ROLE_NAMES[to].toLowerCase()}`
            : !to
              ? `${who} sits out from now on`
              : `${who}: ${ROLE_NAMES[from].toLowerCase()} → ${ROLE_NAMES[to].toLowerCase()}`,
        );
      }
      roles = { ...dto.roles };
      data.roles = roles;
    }

    if (dto.rules) {
      const problems = rulesProblems(dto.rules);
      if (problems.length) throw new BadRequestException(problems.join(' '));
      const markets = await this.realMarkets(
        dto.rules.markets,
        dto.rules.maxLeverage,
      );
      if (!markets.length && !Object.values(roles).includes('scout'))
        throw new BadRequestException(
          'Keep at least one market: there is no scout to pick them.',
        );
      const rules: SessionRules = {
        markets,
        maxLeverage: dto.rules.maxLeverage,
        stopLossPercent: dto.rules.stopLossPercent,
        maxOpenPositions: dto.rules.maxOpenPositions,
        maxTradePercent: dto.rules.maxTradePercent,
        maxDrawdownPercent: dto.rules.maxDrawdownPercent,
        ...(dto.rules.riskLevel !== undefined && {
          riskLevel: dto.rules.riskLevel,
        }),
      };
      changes.push(...ruleChanges(before, rules));
      data.rules = rules as object;
    }

    if (
      dto.roles &&
      !dto.rules &&
      !(session.rules as unknown as SessionRules).markets.length &&
      !Object.values(roles).includes('scout')
    )
      throw new BadRequestException(
        'Keep a scout, or pick markets: there would be no one to pick them.',
      );

    if (dto.briefs || dto.roles) {
      const briefs = Object.fromEntries(
        Object.entries((session.briefs ?? {}) as Record<string, string>).filter(
          ([id]) => roles[id],
        ),
      );
      for (const [id, text] of Object.entries(dto.briefs ?? {})) {
        if (!roles[id] || typeof text !== 'string')
          throw new BadRequestException(
            "Briefs are for the session's crew, by agent id.",
          );
        const brief = text.trim();
        if (brief.length > MAX_BRIEF_LENGTH)
          throw new BadRequestException(
            `Keep each role's description under ${MAX_BRIEF_LENGTH} characters.`,
          );
        const before = briefs[id]?.trim() || ROLE_BRIEFS[roles[id]];
        const now = brief || ROLE_BRIEFS[roles[id]];
        if (before === now) continue;
        if (brief) briefs[id] = brief;
        else delete briefs[id];
        const name = (
          await this.prisma.agent.findUnique({
            where: { id },
            select: { name: true },
          })
        )?.name;
        changes.push(`@${name ?? 'an agent'}'s job: ${now}`);
      }
      data.briefs = briefs;
    }

    if (dto.minutes !== undefined) {
      const endsAt = new Date(
        session.startedAt.getTime() + dto.minutes * 60_000,
      );
      if (endsAt.getTime() < Date.now() + 5 * 60_000)
        throw new BadRequestException(
          'That ends it in less than 5 minutes: stop it instead, or give it longer.',
        );
      if (endsAt.getTime() !== session.endsAt.getTime()) {
        data.endsAt = endsAt;
        data.roundMinutes = quietMinutesFor(dto.minutes);
        changes.push(`runs until ${this.timeWords(endsAt, session.timeZone)}`);
      }
    }

    if (!changes.length) return this.view(session);
    const updated = await this.prisma.tradingSession.update({
      where: { id: session.id },
      data,
    });
    const list = changes.map((c) => `- ${c}`).join('\n');
    await this.announce(
      updated,
      `**Session settings changed** by the user, from now on:\n${list}`,
    );
    await this.queueWake(
      updated,
      `The user changed the session's settings:\n${list}\nThey hold from the next trade (open positions keep their stops). Adjust to them: tighten or close what no longer fits, and say in a line what you're changing. Anyone new to the crew or to a seat: take it up now.`,
    );
    return this.view(updated);
  }

  /** A session with its money: its first snapshot, the start posted, its first round. */
  private async begin(session: TradingSession) {
    await this.prisma.sessionSnapshot.create({
      data: { sessionId: session.id, equityUsd: session.budgetUsd },
    });
    await this.announce(
      session,
      `**${session.mode === 'paper' ? 'Paper' : 'Live'} trading session started** with ${usd(Number(session.budgetUsd))} on Hyperliquid, until ${this.timeWords(session.endsAt, session.timeZone)}. ${await this.crewWords(session)}`,
    );
    await this.tick(session.id);
  }

  /**
   * What the user's Hyperliquid account has free for a live session: its
   * free balance, less what their other live sessions have put up (less
   * what's already in their positions, which Hyperliquid no longer counts
   * as free; all of it for one still being funded).
   */
  private async freeOnHyperliquid(userId: string, except?: string) {
    const account = await this.hyperliquid.account(userId, true);
    const others = await this.prisma.tradingSession.findMany({
      where: {
        userId,
        mode: 'live',
        status: { in: ['funding', 'running', 'paused', 'ending'] },
        ...(except && { id: { not: except } }),
      },
      select: {
        status: true,
        budgetUsd: true,
        trades: { where: { status: 'open' }, select: { marginUsd: true } },
      },
    });
    const reserved = others.reduce(
      (sum, s) =>
        sum +
        (s.status === 'funding'
          ? Number(s.budgetUsd)
          : Math.max(
              0,
              Number(s.budgetUsd) -
                s.trades.reduce((m, t) => m + Number(t.marginUsd), 0),
            )),
      0,
    );
    return {
      free: Math.max(0, account.withdrawable - reserved),
      withdrawable: account.withdrawable,
      reserved,
    };
  }

  /**
   * A live session waiting for its money, on each check: started once it's
   * free on Hyperliquid; meanwhile the wallet on Base is watched, and USDC
   * that's arrived is moved over (once: the stage is claimed first).
   */
  private async fund(session: TradingSession): Promise<string | null> {
    const funding = session.funding as unknown as Funding;
    const now = Date.now();
    let free: number;
    try {
      free = (await this.freeOnHyperliquid(session.userId, session.id)).free;
    } catch (error) {
      this.logger.warn(
        `Session ${session.id} not funded yet: ${String(error)}`,
      );
      return nextSessionTick(now + SESSION_RETRY_MS);
    }
    if (free >= Number(session.budgetUsd)) {
      await this.funded(session, funding);
      return nextSessionTick();
    }
    if (funding.stage === 'depositing' || funding.stage === 'crediting') {
      const sent = Date.parse(funding.depositedAt ?? funding.since);
      if (now - sent > CREDIT_WAIT_MINUTES * 60_000) {
        await this.unfunded(
          session,
          `The deposit hasn't reached Hyperliquid in ${CREDIT_WAIT_MINUTES} minutes${funding.link ? ` ([transaction](${funding.link}))` : ''}. The USDC isn't lost: it lands in your Hyperliquid account, and you can start again then.`,
        );
        return null;
      }
      return nextSessionTick();
    }
    if (now - Date.parse(funding.since) > FUNDING_WAIT_MINUTES * 60_000) {
      await this.unfunded(
        session,
        `No USDC arrived on Base in ${FUNDING_WAIT_MINUTES} minutes.`,
      );
      return null;
    }
    let has: number;
    try {
      has = (await this.hyperliquid.walletUsdc(session.userId, 'base')).usdc;
    } catch (error) {
      this.logger.warn(
        `Session ${session.id}: wallet not read: ${String(error)}`,
      );
      return nextSessionTick(now + SESSION_RETRY_MS);
    }
    if (has < funding.amountUsd) return nextSessionTick();

    // Claimed first, so two checks at once can't both send it.
    const sending: Funding = {
      ...funding,
      stage: 'depositing',
      depositedAt: new Date().toISOString(),
    };
    const { count } = await this.prisma.tradingSession.updateMany({
      where: {
        id: session.id,
        status: 'funding',
        funding: { path: ['stage'], equals: 'waiting' },
      },
      data: { funding: sending as object },
    });
    if (!count) return nextSessionTick();
    try {
      const sent = await this.hyperliquid.deposit(
        session.userId,
        this.traderOf(session),
        { amount: String(funding.amountUsd), network: 'base', checkout: {} },
      );
      const link = 'link' in sent ? sent.link : undefined;
      await this.prisma.tradingSession.update({
        where: { id: session.id },
        data: {
          funding: {
            ...sending,
            stage: 'crediting',
            error: undefined,
            ...(link && { link }),
          } as object,
        },
      });
      await this.announce(
        session,
        `**${funding.amountUsd} USDC is on Base.** Moving it to your Hyperliquid account now${link ? ` ([transaction](${link}))` : ''}: it lands in about 20 seconds, then we start trading.`,
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const tries = funding.tries + 1;
      if (tries >= FUNDING_TRIES) {
        await this.unfunded(
          session,
          `I couldn't move the USDC to Hyperliquid: ${message}`,
        );
        return null;
      }
      await this.prisma.tradingSession.update({
        where: { id: session.id },
        data: {
          funding: { ...funding, tries, error: message } as object,
        },
      });
      if (message !== funding.error)
        await this.announce(
          session,
          `Couldn't move the USDC to Hyperliquid yet: ${message} I'll try again in a minute.`,
        );
      return nextSessionTick(now + 60_000);
    }
    return nextSessionTick();
  }

  /** Its money is on Hyperliquid: it starts now, for its full length. */
  private async funded(session: TradingSession, funding: Funding) {
    const now = new Date();
    const { count } = await this.prisma.tradingSession.updateMany({
      where: { id: session.id, status: 'funding' },
      data: {
        status: 'running',
        startedAt: now,
        endsAt: new Date(now.getTime() + funding.minutes * 60_000),
        nextRoundAt: now,
        funding: { ...funding, stage: 'done' } as object,
      },
    });
    if (!count) return;
    await this.begin(
      await this.prisma.tradingSession.findUniqueOrThrow({
        where: { id: session.id },
      }),
    );
  }

  /** It never got its money (or the user called it off first): ended, nothing traded. */
  private async unfunded(
    session: TradingSession,
    why: string,
    reason: 'unfunded' | 'stopped' = 'unfunded',
  ) {
    const funding = session.funding as unknown as Funding | null;
    const { count } = await this.prisma.tradingSession.updateMany({
      where: { id: session.id, status: 'funding' },
      data: {
        status: 'ended',
        endReason: reason,
        endedAt: new Date(),
        pendingWakes: [],
        result: bookOf(Number(session.budgetUsd), [], new Map()) as object,
      },
    });
    if (!count) return;
    const moved =
      funding && funding.stage !== 'waiting'
        ? ` The ${funding.amountUsd} USDC moved stays in your Hyperliquid account for the next one.`
        : '';
    await this.announce(
      session,
      `**Live session didn't start.** ${why} Nothing was traded.${moved}`,
    );
  }

  /**
   * Picks up a session that was stopped, or ended on a problem (the
   * network, a model): the same crew, limits and book (what it made and
   * lost so far), trading again for the time it had left (at least the
   * shortest session). Only the group's latest, with nothing else running
   * there; live, the money left must still be free on Hyperliquid.
   */
  async resume(user: PublicUser, organisationId: string, sessionId: string) {
    const session = await this.owned(user, organisationId, sessionId);
    if (session.status !== 'ended')
      throw new ConflictException(
        "It's still going: there's nothing to resume.",
      );
    if (session.endReason !== 'stopped' && session.endReason !== 'failed')
      throw new ConflictException(
        session.endReason === 'time'
          ? 'Its time ran out: start a new one instead.'
          : session.endReason === 'drawdown'
            ? 'It hit its loss limit: start a new one instead.'
            : 'It never started: start a new one instead.',
      );
    const newer = await this.prisma.tradingSession.findFirst({
      where: {
        conversationId: session.conversationId,
        id: { not: session.id },
        OR: [
          { startedAt: { gt: session.startedAt } },
          { status: { in: ['funding', 'running', 'paused', 'ending'] } },
        ],
      },
      select: { id: true },
    });
    if (newer)
      throw new ConflictException(
        'A newer session is in this group: only the latest can be resumed.',
      );
    const book = session.result as unknown as Book | null;
    const left = Math.max(
      0,
      session.endsAt.getTime() - (session.endedAt ?? session.endsAt).getTime(),
    );
    const minutes = Math.max(MIN_SESSION_MINUTES, Math.ceil(left / 60_000));
    if (session.mode === 'live') {
      const need = book?.equityUsd ?? Number(session.budgetUsd);
      const { free } = await this.freeOnHyperliquid(
        session.userId,
        session.id,
      ).catch((error: unknown) => {
        throw new BadRequestException(
          error instanceof Error ? error.message : String(error),
        );
      });
      if (free < need)
        throw new BadRequestException(
          `It needs ${usd(need)} free on Hyperliquid to pick up where it left off, and there's ${usd(free)}: deposit more, or start a new one.`,
        );
    }
    const now = new Date();
    const { count } = await this.prisma.tradingSession.updateMany({
      where: { id: session.id, status: 'ended' },
      data: {
        status: 'running',
        endReason: null,
        endedAt: null,
        result: Prisma.DbNull,
        pendingWakes: [],
        endsAt: new Date(now.getTime() + minutes * 60_000),
        nextRoundAt: now,
      },
    });
    if (!count) throw new ConflictException('It was just changed: try again.');
    const resumed = await this.prisma.tradingSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    await this.announce(
      resumed,
      `**Trading session resumed**, picking up where it left off${book ? ` at ${usd(book.equityUsd)} (${signed(book.totalPnlUsd)} so far)` : ''}, until ${this.timeWords(resumed.endsAt, resumed.timeZone)}. ${await this.crewWords(resumed)}`,
    );
    await this.tick(resumed.id);
    await this.queue.plan({ sessionId: resumed.id, at: nextSessionTick() });
    return this.view(
      await this.prisma.tradingSession.findUniqueOrThrow({
        where: { id: session.id },
      }),
    );
  }

  /**
   * The user pauses it: no more rounds or trades, and its clock stops, but
   * what it holds stays open with its stops and targets, and the loss limit
   * still holds (tick). Continued with carryOn.
   */
  async pause(user: PublicUser, organisationId: string, sessionId: string) {
    const session = await this.owned(user, organisationId, sessionId);
    if (session.status !== 'running')
      throw new ConflictException(
        session.status === 'paused'
          ? "It's paused already."
          : 'Only a running session can be paused.',
      );
    const { count } = await this.prisma.tradingSession.updateMany({
      where: { id: session.id, status: 'running' },
      data: { status: 'paused', pausedAt: new Date() },
    });
    if (!count) throw new ConflictException('It was just changed: try again.');
    const open = await this.openTrades(session.id);
    await this.announce(
      session,
      `**Session paused.** The crew stops trading and the clock stops until you continue.${open.length ? ` The ${open.length} open position${open.length === 1 ? '' : 's'} stay${open.length === 1 ? 's' : ''} open with ${open.length === 1 ? 'its' : 'their'} stops and targets, and the loss limit still holds.` : ''}`,
    );
    return this.view(
      await this.prisma.tradingSession.findUniqueOrThrow({
        where: { id: session.id },
      }),
    );
  }

  /** A paused session goes on: its end moves by the time it was paused. */
  async carryOn(user: PublicUser, organisationId: string, sessionId: string) {
    const session = await this.owned(user, organisationId, sessionId);
    if (session.status !== 'paused' || !session.pausedAt)
      throw new ConflictException("It isn't paused.");
    const now = new Date();
    const endsAt = new Date(
      session.endsAt.getTime() + (now.getTime() - session.pausedAt.getTime()),
    );
    const { count } = await this.prisma.tradingSession.updateMany({
      where: { id: session.id, status: 'paused' },
      data: {
        status: 'running',
        pausedAt: null,
        pendingWakes: [],
        endsAt,
        nextRoundAt: now,
      },
    });
    if (!count) throw new ConflictException('It was just changed: try again.');
    const going = await this.prisma.tradingSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    await this.announce(
      going,
      `**Session continued**, until ${this.timeWords(going.endsAt, going.timeZone)}. ${await this.crewWords(going)}`,
    );
    await this.tick(going.id);
    await this.queue.plan({ sessionId: going.id, at: nextSessionTick() });
    return this.view(
      await this.prisma.tradingSession.findUniqueOrThrow({
        where: { id: session.id },
      }),
    );
  }

  /** The user stops it: everything it holds is closed. */
  async stop(user: PublicUser, organisationId: string, sessionId: string) {
    await this.member(user, organisationId);
    const session = await this.prisma.tradingSession.findFirst({
      where: { id: sessionId, userId: user.id, organisationId },
    });
    if (!session) throw new NotFoundException('No such session.');
    if (session.status === 'funding')
      await this.unfunded(session, 'You called it off.', 'stopped');
    if (session.status === 'running' || session.status === 'paused')
      await this.finish(session, 'stopped');
    return this.view(
      await this.prisma.tradingSession.findUniqueOrThrow({
        where: { id: session.id },
      }),
    );
  }

  /** An ended session's receipt for its owner (the slip they download): the figures, the trades and the crew. */
  async receipt(user: PublicUser, organisationId: string, sessionId: string) {
    const session = await this.owned(user, organisationId, sessionId);
    if (session.status !== 'ended')
      throw new ConflictException('Its receipt is ready once it has ended.');
    return this.receiptOf(session);
  }

  private async receiptOf(session: TradingSession) {
    const [trades, snapshots, proposals, watchesHit, members] =
      await Promise.all([
        this.prisma.sessionTrade.findMany({
          where: { sessionId: session.id, status: 'closed' },
          orderBy: { openedAt: 'asc' },
        }),
        this.prisma.sessionSnapshot.findMany({
          where: { sessionId: session.id },
          orderBy: { at: 'asc' },
          select: { at: true, equityUsd: true },
        }),
        this.prisma.sessionProposal.groupBy({
          by: ['status'],
          where: { sessionId: session.id },
          _count: true,
        }),
        this.prisma.sessionWatch.count({
          where: { sessionId: session.id, status: 'triggered' },
        }),
        this.members(session),
      ]);
    const avatars = new Map(
      (
        await this.prisma.agent.findMany({
          where: { id: { in: members.map((m) => m.id) } },
          select: { id: true, avatar: true },
        })
      ).map((a) => [a.id, a.avatar]),
    );
    const book =
      (session.result as unknown as Book | null) ??
      bookOf(Number(session.budgetUsd), [], new Map());
    const results = trades.map((t) => ({
      market: t.market,
      side: t.side as 'long' | 'short',
      leverage: t.leverage,
      marginUsd: Number(t.marginUsd),
      pnlUsd: Math.round((num(t.pnlUsd) ?? 0) * 100) / 100,
      by: members.find((m) => m.id === t.agentId)?.name ?? null,
    }));
    const byPnl = [...results].sort((a, b) => b.pnlUsd - a.pnlUsd);
    const wins = results.filter((t) => t.pnlUsd > 0);
    const losses = results.filter((t) => t.pnlUsd <= 0);
    const markets = new Map<string, { trades: number; netUsd: number }>();
    for (const t of results) {
      const m = markets.get(t.market) ?? { trades: 0, netUsd: 0 };
      m.trades++;
      m.netUsd += t.pnlUsd;
      markets.set(t.market, m);
    }
    const reviewed = (status: string) =>
      proposals.find((p) => p.status === status)?._count ?? 0;
    // The balance over time, at most 60 points (the last one kept).
    const every = Math.max(1, Math.ceil(snapshots.length / 60));
    const curve = snapshots.filter(
      (_, i) => i % every === 0 || i === snapshots.length - 1,
    );
    return {
      mode: session.mode as SessionMode,
      venue: 'Hyperliquid',
      endReason: session.endReason,
      startedAt: session.startedAt.toISOString(),
      endedAt: (session.endedAt ?? session.endsAt).toISOString(),
      budgetUsd: Number(session.budgetUsd),
      netUsd: book.totalPnlUsd,
      equityUsd: book.equityUsd,
      feesUsd: book.feesUsd,
      volumeUsd: book.volumeUsd,
      trades: results.length,
      wins: wins.length,
      losses: losses.length,
      wonUsd: wins.reduce((s, t) => s + t.pnlUsd, 0),
      lostUsd: losses.reduce((s, t) => s + t.pnlUsd, 0),
      best: byPnl[0] && byPnl[0].pnlUsd > 0 ? byPnl[0] : null,
      worst:
        byPnl.length > 1 && byPnl[byPnl.length - 1].pnlUsd < 0
          ? byPnl[byPnl.length - 1]
          : null,
      /** Each closed trade, in the order opened (the first 30): the slip's item lines. */
      items: results.slice(0, 30),
      byMarket: [...markets.entries()]
        .map(([market, m]) => ({ market, ...m }))
        .sort((a, b) => b.netUsd - a.netUsd),
      reviews: {
        approved: reviewed('approved'),
        rejected: reviewed('rejected'),
      },
      watchesHit,
      rounds: session.rounds,
      crew: members.map((m) => ({
        name: m.name,
        role: m.role,
        avatar: avatars.get(m.id) ?? null,
      })),
      equity: curve.map((s) => ({
        at: s.at.toISOString(),
        equityUsd: Number(s.equityUsd),
      })),
    };
  }

  /** One of the user's sessions in the organisation. */
  private async owned(
    user: PublicUser,
    organisationId: string,
    sessionId: string,
  ) {
    await this.member(user, organisationId);
    const session = await this.prisma.tradingSession.findFirst({
      where: { id: sessionId, userId: user.id, organisationId },
    });
    if (!session) throw new NotFoundException('No such session.');
    return session;
  }

  /**
   * Deletes a session and its part of the group chat: every message from
   * its start to its end (and its last round's replies just after, up to
   * the user's next message), its trades, proposals, watches and chart.
   * A running one is stopped first, its positions closed.
   */
  async remove(user: PublicUser, organisationId: string, sessionId: string) {
    await this.member(user, organisationId);
    let session = await this.prisma.tradingSession.findFirst({
      where: { id: sessionId, userId: user.id, organisationId },
    });
    if (!session) throw new NotFoundException('No such session.');
    if (session.status === 'funding')
      await this.unfunded(session, 'You called it off.', 'stopped');
    if (session.status === 'running' || session.status === 'paused')
      await this.finish(session, 'stopped');
    session = await this.prisma.tradingSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    if (session.status !== 'ended')
      throw new ConflictException(
        "It's still closing its positions: try again in a moment.",
      );
    // A reply still being written would write into what's deleted: stopped first.
    await this.quiet(user, session);

    const endedAt = session.endedAt ?? new Date();
    const tail = new Date(endedAt.getTime() + JUST_ENDED_MS);
    // The user's own next message (not one of the session's) ends its part.
    const after = await this.prisma.message.findMany({
      where: {
        conversationId: session.conversationId,
        role: 'USER',
        createdAt: { gt: endedAt, lt: tail },
      },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true, metadata: true },
    });
    const next = after.find(
      (m) => (m.metadata as { via?: string } | null)?.via !== 'session',
    );
    const until = next?.createdAt ?? tail;
    await this.prisma.$transaction([
      this.prisma.message.deleteMany({
        where: {
          conversationId: session.conversationId,
          createdAt: { gte: session.startedAt, lt: until },
        },
      }),
      this.prisma.tradingSession.delete({ where: { id: session.id } }),
    ]);
  }

  /** Stops the group chat's reply in progress, if any, and waits (a few seconds at most) for it to end. */
  private async quiet(user: PublicUser, session: TradingSession) {
    const conversation = await this.prisma.conversation.findUnique({
      where: { id: session.conversationId },
      select: { agentId: true, runningSince: true },
    });
    if (!conversation?.runningSince) return;
    await this.chat.stop(
      user,
      session.organisationId,
      conversation.agentId,
      session.conversationId,
    );
    for (let i = 0; i < QUIET_WAIT_MS / 250; i++) {
      const now = await this.prisma.conversation.findUnique({
        where: { id: session.conversationId },
        select: { runningSince: true },
      });
      if (!now?.runningSince) return;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new ConflictException(
      'The team is still finishing a reply: try again in a few seconds.',
    );
  }

  // ---------- The check every 15 s (SessionQueue) ----------

  /** One check: the next one's time (ISO), or null once the session has ended. */
  async tick(sessionId: string): Promise<string | null> {
    const session = await this.prisma.tradingSession.findUnique({
      where: { id: sessionId },
    });
    if (!session) return null;
    if (session.status === 'funding') return this.fund(session);
    if (session.status !== 'running' && session.status !== 'paused')
      return null;
    let mids: Map<string, number>;
    try {
      mids = await this.mids(session);
      if (session.mode === 'live') await this.reconcile(session);
      else await this.paperExits(session, mids);
      await this.trail(session, mids);
    } catch (error) {
      this.logger.warn(`Session ${session.id} not checked: ${String(error)}`);
      return nextSessionTick(Date.now() + SESSION_RETRY_MS);
    }
    const book = await this.book(session, mids);
    await this.snapshot(session, book);
    const rules = session.rules as unknown as SessionRules;
    if (drawdownHit(rules, book)) {
      await this.finish(session, 'drawdown');
      return null;
    }
    // Paused: its stops, targets and loss limit hold; the clock and the crew wait.
    if (session.status === 'paused') return nextSessionTick();
    if (Date.now() >= session.endsAt.getTime()) {
      await this.finish(session, 'time');
      return null;
    }
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: { lastTickAt: new Date() },
    });
    await this.wakeUps(session, mids);
    const fresh = await this.prisma.tradingSession.findUniqueOrThrow({
      where: { id: session.id },
    });
    if (
      !(await this.flushWakes(fresh)) &&
      Date.now() >= fresh.nextRoundAt.getTime()
    )
      await this.checkIn(fresh, book, mids);
    return nextSessionTick();
  }

  /** Running sessions, for the sweep that restarts a broken chain. */
  async running(): Promise<string[]> {
    const rows = await this.prisma.tradingSession.findMany({
      where: { status: { in: ['funding', 'running', 'paused'] } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }

  // ---------- For the agents' tools ----------

  /** The session running in a conversation, if any. */
  runningIn(conversationId: string) {
    return this.prisma.tradingSession.findFirst({
      where: { conversationId, status: 'running' },
    });
  }

  /** An agent's role in a session (none: not in it). */
  roleOf(session: TradingSession, agentId: string): SessionRole | undefined {
    return (session.roles as Record<string, SessionRole>)[agentId];
  }

  /** The session as the agents read it: money, positions, limits, time left. */
  async status(session: TradingSession) {
    const mids = await this.mids(session);
    const book = await this.book(session, mids);
    const open = await this.openTrades(session.id);
    const rules = session.rules as unknown as SessionRules;
    return {
      mode: session.mode,
      timeLeft: this.leftWords(session.endsAt),
      budget: usd(book.budgetUsd),
      equity: usd(book.equityUsd),
      result: `${signed(book.totalPnlUsd)} (${this.percent(book)})`,
      freeForNewTrades: usd(book.availableUsd),
      fees: usd(book.feesUsd),
      trades: `${book.closed} closed (${book.wins} won, ${book.losses} lost), ${book.open} open`,
      openPositions: open.map((t) => {
        const price = mids.get(t.market) ?? Number(t.entryPrice);
        const result = pnl(
          t.side === 'long',
          Number(t.size),
          Number(t.entryPrice),
          price,
        );
        return {
          market: t.market,
          side: t.side,
          leverage: `${t.leverage}x`,
          margin: usd(Number(t.marginUsd)),
          entry: priceWords(Number(t.entryPrice)),
          price: priceWords(price),
          stopLoss: priceWords(Number(t.stopLoss)),
          ...(t.takeProfit && { takeProfit: priceWords(Number(t.takeProfit)) }),
          result: signed(result),
          openFor: this.agoWords(t.openedAt),
        };
      }),
      waitingForReview: (
        await this.prisma.sessionProposal.findMany({
          where: { sessionId: session.id, status: 'pending' },
          orderBy: { createdAt: 'asc' },
        })
      ).map((p) => ({
        proposalId: p.id,
        trade: `${p.side} ${p.market} ${p.leverage}x, ${usd(Number(p.marginUsd))} margin${p.stopLoss ? `, stop ${priceWords(Number(p.stopLoss))}` : ''}${p.takeProfit ? `, target ${priceWords(Number(p.takeProfit))}` : ''}`,
        why: p.reason,
        waiting: this.agoWords(p.createdAt),
      })),
      watching: (
        await this.prisma.sessionWatch.findMany({
          where: { sessionId: session.id, status: 'watching' },
          orderBy: { createdAt: 'asc' },
        })
      ).map((w) => ({
        market: w.market,
        when: `${w.trigger} ${priceWords(Number(w.price))}`,
        idea: `${w.side}: ${w.note}`,
      })),
      limits: rules,
    };
  }

  /** Opens a position for the session, within its limits; paper fills at the price now. */
  async open(session: TradingSession, agentId: string, ask: OpenTrade) {
    const { rules, market, mid, isLong } = await this.vet(session, ask);

    let entry: number;
    let size: number;
    let fees: number;
    let positionId: string | null = null;
    if (session.mode === 'paper') {
      entry = paperFill(mid, isLong);
      size = (ask.marginUsd * ask.leverage) / entry;
      fees = paperFee(size * entry);
    } else {
      const account = await this.hyperliquid.account(session.userId, true);
      if (account.positions.some((p) => p.market === market.name))
        throw new ToolInputError(
          `The user already has a ${market.name} position on Hyperliquid outside this session: pick another market.`,
        );
      const stop = stopFor(rules, isLong, mid, ask.leverage, ask.stopLoss);
      const review = await this.hyperliquid.reviewOpen(session.userId, null, {
        market: market.name,
        side: ask.side,
        sizeUsd: money(ask.marginUsd * ask.leverage),
        leverage: ask.leverage,
        marginMode: market.isolatedOnly ? 'isolated' : 'cross',
        // No fixed target: winners run on the trailing stop.
        stopLoss: priceText(stop, market.szDecimals),
      });
      const opened = await this.watcher.open(
        {
          organisationId: session.organisationId,
          userId: session.userId,
          agentId,
          conversationId: session.conversationId,
        },
        review.input,
        // The session's limits stand in for the agent's own trading rules.
        true,
      );
      if (opened.status !== 'opened' || !('filledPrice' in opened))
        throw new ToolInputError(
          "Hyperliquid didn't fill it: nothing was opened.",
        );
      entry = opened.filledPrice;
      size = opened.filledSize;
      fees = paperFee(size * entry);
      const position = await this.prisma.perpsPosition.findFirst({
        where: { userId: session.userId, market: market.name, status: 'open' },
        orderBy: { openedAt: 'desc' },
        select: { id: true },
      });
      positionId = position?.id ?? null;
    }
    const stop = stopFor(rules, isLong, entry, ask.leverage, ask.stopLoss);
    const trade = await this.prisma.sessionTrade.create({
      data: {
        sessionId: session.id,
        agentId,
        market: market.name,
        side: ask.side,
        size: String(size),
        entryPrice: String(entry),
        leverage: ask.leverage,
        marginUsd: money((size * entry) / ask.leverage),
        stopLoss: String(stop),
        trailGap: String(Math.abs(entry - stop)),
        feesUsd: String(fees),
        reason: ask.reason?.slice(0, 500),
        positionId,
      },
    });
    return {
      opened: `${ask.side} ${market.name} at ${priceWords(entry)}, ${ask.leverage}x, ${usd(Number(trade.marginUsd))} margin`,
      stopLoss: priceWords(stop),
      trailing: `Once it's up ${usd(Math.abs(entry - stop) * size)} (what its stop risks), the stop follows the price at that distance: no take profit, it runs until the price turns.`,
      ...(stop !== ask.stopLoss && {
        note: `The stop is at ${priceWords(stop)}: the session's loss limit per trade (${rules.stopLossPercent}% of margin)${ask.stopLoss !== undefined ? ', tighter than the one asked for' : ''}.`,
      }),
      mode: session.mode,
    };
  }

  /** Closes the session's position in a market. */
  async close(
    session: TradingSession,
    marketName: string,
    closedBy: 'agent' | 'session_end',
    reason?: string,
  ) {
    const trade = (await this.openTrades(session.id)).find(
      (t) => t.market.toLowerCase() === marketName.trim().toLowerCase(),
    );
    if (!trade)
      throw new ToolInputError(
        `This session has no open position in ${marketName}.`,
      );
    if (session.mode === 'paper') {
      const mids = await this.mids(session, [trade.market]);
      const mid = mids.get(trade.market);
      if (!mid)
        throw new ToolInputError(
          `There's no price for ${trade.market} right now.`,
        );
      return this.closePaper(
        session,
        trade,
        paperFill(mid, trade.side !== 'long'),
        closedBy,
        reason,
      );
    }
    await this.hyperliquid.close(session.userId, { market: trade.market });
    // Its result from the account's fills, now rather than at the next watch.
    await this.watcher.check(session.userId).catch(() => null);
    const done = await this.settleLive(session, trade, closedBy, reason);
    return {
      closed: `${trade.side} ${trade.market}`,
      ...(done?.pnlUsd !== undefined && {
        result: signed(Number(done.pnlUsd)),
      }),
    };
  }

  /** Moves a position's stop loss (only tighter than the session's limit) or take profit. */
  async protect(
    session: TradingSession,
    marketName: string,
    change: { stopLoss?: number; takeProfit?: number },
  ) {
    const rules = session.rules as unknown as SessionRules;
    const trade = (await this.openTrades(session.id)).find(
      (t) => t.market.toLowerCase() === marketName.trim().toLowerCase(),
    );
    if (!trade)
      throw new ToolInputError(
        `This session has no open position in ${marketName}.`,
      );
    const isLong = trade.side === 'long';
    const mids = await this.mids(session, [trade.market]);
    const price = mids.get(trade.market) ?? Number(trade.entryPrice);
    const stop =
      change.stopLoss === undefined
        ? Number(trade.stopLoss)
        : stopFor(
            rules,
            isLong,
            Number(trade.entryPrice),
            trade.leverage,
            change.stopLoss,
          );
    if (isLong ? stop >= price : stop <= price)
      throw new ToolInputError(
        `That stop is past the price (${priceWords(price)}): close the position instead.`,
      );
    const now = Number(trade.stopLoss);
    if (isLong ? stop < now : stop > now)
      throw new ToolInputError(
        `Stops only move tighter: this one is at ${priceWords(now)} already.`,
      );
    if (
      change.takeProfit !== undefined &&
      (isLong ? change.takeProfit <= price : change.takeProfit >= price)
    )
      throw new ToolInputError(
        `A ${trade.side}'s take profit goes ${isLong ? 'above' : 'below'} the price (${priceWords(price)}).`,
      );
    if (session.mode === 'live') {
      const market = await this.hyperliquid.market(trade.market);
      await this.hyperliquid.setTpsl(session.userId, null, {
        market: trade.market,
        stopLoss: priceText(stop, market.szDecimals),
        ...(change.takeProfit !== undefined && {
          takeProfit: priceText(change.takeProfit, market.szDecimals),
        }),
      });
    }
    await this.prisma.sessionTrade.update({
      where: { id: trade.id },
      data: {
        stopLoss: String(stop),
        ...(change.takeProfit !== undefined && {
          takeProfit: String(change.takeProfit),
        }),
      },
    });
    return {
      market: trade.market,
      stopLoss: priceWords(stop),
      ...(change.takeProfit !== undefined && {
        takeProfit: priceWords(change.takeProfit),
      }),
      ...(change.stopLoss !== undefined &&
        stop !== change.stopLoss && {
          note: `Kept at ${priceWords(stop)}: the session's loss limit per trade.`,
        }),
    };
  }

  // ---------- Working as a team: proposals, reviews, watches ----------

  /** Does the crew have a risk manager? Then every trade is proposed and reviewed. */
  hasReviewer(session: Pick<TradingSession, 'roles'>) {
    return Object.values(session.roles as Record<string, SessionRole>).includes(
      'risk',
    );
  }

  /**
   * A trader asks to open a trade: checked against the limits now, then
   * kept until a risk manager approves it (and it opens) or rejects it.
   */
  async propose(
    session: TradingSession,
    agentId: string,
    ask: OpenTrade & { reason: string },
  ) {
    const { market, mid } = await this.vet(session, ask);
    await this.expireProposals(session);
    const pending = await this.prisma.sessionProposal.findFirst({
      where: { sessionId: session.id, market: market.name, status: 'pending' },
    });
    if (pending)
      throw new ToolInputError(
        `A ${market.name} trade is already waiting for review: wait for it, or ask the risk manager about it.`,
      );
    const proposal = await this.prisma.sessionProposal.create({
      data: {
        sessionId: session.id,
        agentId,
        market: market.name,
        side: ask.side,
        marginUsd: money(ask.marginUsd),
        leverage: ask.leverage,
        ...(ask.stopLoss !== undefined && { stopLoss: String(ask.stopLoss) }),
        ...(ask.takeProfit !== undefined && {
          takeProfit: String(ask.takeProfit),
        }),
        reason: ask.reason.slice(0, 500),
      },
    });
    const reviewers = (await this.members(session)).filter(
      (m) => m.role === 'risk',
    );
    return {
      proposed: `${ask.side} ${market.name} ${ask.leverage}x with ${usd(ask.marginUsd)} margin, price now ${priceWords(mid)}`,
      proposalId: proposal.id,
      status: 'waiting for review',
      next: `Tag ${reviewers.map((r) => `@${r.name}`).join(' or ')} in your reply so they review it (it expires in ${PROPOSAL_TTL_MS / 60_000} minutes). It opens only once approved.`,
    };
  }

  /**
   * The risk manager's decision on a proposed trade. Approving opens it
   * (smaller, lower leverage or a tighter stop if they say so: never more
   * risk than asked); rejecting closes it with their reason.
   */
  async review(
    session: TradingSession,
    reviewerId: string,
    decision: {
      proposalId?: string;
      approve: boolean;
      note: string;
      marginUsd?: number;
      leverage?: number;
      stopLoss?: number;
      takeProfit?: number;
    },
  ) {
    await this.expireProposals(session);
    const proposal = await this.prisma.sessionProposal.findFirst({
      where: {
        sessionId: session.id,
        status: 'pending',
        ...(decision.proposalId && { id: decision.proposalId }),
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!proposal)
      throw new ToolInputError(
        decision.proposalId
          ? "That proposal isn't waiting for review any more (decided, or expired after 10 minutes)."
          : 'No trade is waiting for review.',
      );
    const trader = (await this.members(session)).find(
      (m) => m.id === proposal.agentId,
    );
    const tag = trader ? `@${trader.name}` : 'the trader';
    const decide = (status: string, note: string, tradeId?: string) =>
      this.prisma.sessionProposal.update({
        where: { id: proposal.id },
        data: {
          status,
          reviewerId,
          reviewNote: note.slice(0, 500),
          decidedAt: new Date(),
          ...(tradeId && { tradeId }),
        },
      });
    if (!decision.approve) {
      await decide('rejected', decision.note);
      return {
        rejected: `${proposal.side} ${proposal.market}`,
        next: `Tell ${tag} why in your reply, and what would change your mind.`,
      };
    }
    const isLong = proposal.side === 'long';
    const asked = {
      marginUsd: Number(proposal.marginUsd),
      leverage: proposal.leverage,
      stopLoss: num(proposal.stopLoss),
      takeProfit: num(proposal.takeProfit),
    };
    // Only less risk than asked.
    const changes: string[] = [];
    if (decision.marginUsd !== undefined) {
      if (decision.marginUsd > asked.marginUsd)
        throw new ToolInputError(
          `You can only make it smaller: ${tag} asked for ${usd(asked.marginUsd)}.`,
        );
      changes.push(`margin ${usd(decision.marginUsd)}`);
    }
    if (decision.leverage !== undefined) {
      if (decision.leverage > asked.leverage)
        throw new ToolInputError(
          `You can only lower the leverage: ${tag} asked for ${asked.leverage}x.`,
        );
      changes.push(`${decision.leverage}x`);
    }
    if (decision.stopLoss !== undefined) {
      if (
        asked.stopLoss !== undefined &&
        (isLong
          ? decision.stopLoss < asked.stopLoss
          : decision.stopLoss > asked.stopLoss)
      )
        throw new ToolInputError(
          `You can only tighten the stop: ${tag} asked for ${priceWords(asked.stopLoss)}.`,
        );
      changes.push(`stop ${priceWords(decision.stopLoss)}`);
    }
    if (decision.takeProfit !== undefined)
      changes.push(`target ${priceWords(decision.takeProfit)}`);
    const note = changes.length
      ? `${decision.note} (changed: ${changes.join(', ')})`
      : decision.note;
    try {
      const opened = await this.open(session, proposal.agentId, {
        market: proposal.market,
        side: proposal.side as 'long' | 'short',
        marginUsd: decision.marginUsd ?? asked.marginUsd,
        leverage: decision.leverage ?? asked.leverage,
        stopLoss: decision.stopLoss ?? asked.stopLoss,
        takeProfit: decision.takeProfit ?? asked.takeProfit,
        reason: proposal.reason,
      });
      const trade = await this.prisma.sessionTrade.findFirst({
        where: {
          sessionId: session.id,
          market: proposal.market,
          status: 'open',
        },
        orderBy: { openedAt: 'desc' },
        select: { id: true },
      });
      await decide('approved', note, trade?.id);
      return {
        approved: true,
        ...opened,
        next: `Tell ${tag} it's open${changes.length ? ', and what you changed' : ''}.`,
      };
    } catch (error) {
      if (!(error instanceof ToolInputError)) throw error;
      await decide('failed', `${note}. Couldn't open: ${error.message}`);
      throw new ToolInputError(
        `Approved, but it couldn't open: ${error.message} Tell ${tag}.`,
      );
    }
  }

  /**
   * An analyst asks to be told when a price is reached: the session's
   * traders are woken with the idea then (a breakout, a pullback).
   */
  async watch(
    session: TradingSession,
    agentId: string,
    ask: {
      market: string;
      trigger: 'above' | 'below';
      price: number;
      side: 'long' | 'short';
      note: string;
      hours?: number;
    },
  ) {
    const rules = session.rules as unknown as SessionRules;
    const market = await this.hyperliquid.market(ask.market);
    if (!rules.markets.includes(market.name))
      throw new ToolInputError(
        `${market.name} isn't one of this session's markets (${rules.markets.join(', ')}).`,
      );
    const mid = (await this.mids(session, [market.name])).get(market.name);
    if (!mid)
      throw new ToolInputError(
        `There's no price for ${market.name} right now.`,
      );
    if (ask.trigger === 'above' ? ask.price <= mid : ask.price >= mid)
      throw new ToolInputError(
        `${market.name} is at ${priceWords(mid)} already: a watch ${ask.trigger} ${priceWords(ask.price)} would go off at once. Post the idea to the trader now instead.`,
      );
    // The same idea set again replaces the old one.
    await this.prisma.sessionWatch.updateMany({
      where: {
        sessionId: session.id,
        market: market.name,
        side: ask.side,
        status: 'watching',
      },
      data: { status: 'expired' },
    });
    const active = await this.prisma.sessionWatch.count({
      where: { sessionId: session.id, status: 'watching' },
    });
    if (active >= MAX_WATCHES)
      throw new ToolInputError(
        `${MAX_WATCHES} watches are set already: that's the most. Let one go off or expire first.`,
      );
    const hours = Math.min(Math.max(ask.hours ?? 3, 0.25), 24);
    const expiresAt = new Date(
      Math.min(Date.now() + hours * 3_600_000, session.endsAt.getTime()),
    );
    await this.prisma.sessionWatch.create({
      data: {
        sessionId: session.id,
        agentId,
        market: market.name,
        trigger: ask.trigger,
        price: String(ask.price),
        side: ask.side,
        note: ask.note.slice(0, 500),
        expiresAt,
      },
    });
    return {
      watching: `${market.name} ${ask.trigger} ${priceWords(ask.price)} (now ${priceWords(mid)}), until ${this.timeWords(expiresAt, session.timeZone)}`,
      next: 'The traders are woken with your idea when it gets there. Nothing more to do for it.',
    };
  }

  // ---------- Inside ----------

  /** A trade checked against the session's limits at the price now: refused (ToolInputError) with every reason. */
  private async vet(session: TradingSession, ask: OpenTrade) {
    const rules = session.rules as unknown as SessionRules;
    const market = await this.hyperliquid.market(ask.market);
    const mids = await this.mids(session, [market.name]);
    const mid = mids.get(market.name) ?? market.midPx ?? market.markPx;
    if (!mid)
      throw new ToolInputError(
        `There's no price for ${market.name} right now.`,
      );
    const isLong = ask.side === 'long';
    const book = await this.book(session, mids);
    const open = await this.openTrades(session.id);
    const problems = openProblems(rules, book, open, {
      market: market.name,
      side: ask.side,
      marginUsd: ask.marginUsd,
      leverage: ask.leverage,
      price: mid,
      stopLoss: ask.stopLoss,
      takeProfit: ask.takeProfit,
    });
    if (ask.leverage > market.maxLeverage)
      problems.push(`${market.name} trades at ${market.maxLeverage}x at most.`);
    if (rules.riskLevel !== undefined)
      problems.push(
        ...riskProblems(
          rules,
          book.budgetUsd,
          {
            market: market.name,
            side: ask.side,
            marginUsd: ask.marginUsd,
            leverage: ask.leverage,
            price: mid,
            stopLoss: ask.stopLoss,
          },
          await this.readMarket(market.name),
        ),
      );
    if (problems.length) throw new ToolInputError(problems.join(' '));
    return { rules, market, mid, isLong };
  }

  /** A market's hourly swing and trend, for the risk checks: null when the candles can't be read (they're skipped then). */
  private async readMarket(market: string): Promise<MarketRead | null> {
    try {
      const found = await this.hyperliquid.candles(market, '1h', 100);
      const summary = summarize(found.candles);
      if (!summary) return null;
      return {
        atrPercent: summary.atrPercent ?? null,
        trend: (summary.trend ?? null) as MarketRead['trend'],
      };
    } catch {
      return null;
    }
  }

  /**
   * The team checks in because it's been quiet a while: where things stand,
   * and each role asked in turn (analysts, risk, traders). Everything else
   * wakes only the agent whose job it is (wakeUps).
   */
  private async checkIn(
    session: TradingSession,
    book: Book,
    mids: Map<string, number>,
  ) {
    const members = await this.members(session);
    const order: SessionRole[] = ['scout', 'analyst', 'risk', 'trader'];
    const asked = order.flatMap((role) =>
      members.filter((m) => m.role === role),
    );
    const open = await this.openTrades(session.id);
    const positions = open.length
      ? open
          .map((t) => {
            const price = mids.get(t.market) ?? Number(t.entryPrice);
            const result = pnl(
              t.side === 'long',
              Number(t.size),
              Number(t.entryPrice),
              price,
            );
            return `${t.side} ${t.market} ${t.leverage}x (${signed(result)})`;
          })
          .join(', ')
      : 'none';
    const reviewed = this.hasReviewer(session);
    const unpicked = !(session.rules as unknown as SessionRules).markets.length;
    // Nothing opened for a while: push for something new, not more waiting.
    const lastOpened = await this.prisma.sessionTrade.findFirst({
      where: { sessionId: session.id },
      orderBy: { openedAt: 'desc' },
      select: { openedAt: true },
    });
    const idleMinutes = Math.floor(
      (Date.now() - (lastOpened?.openedAt ?? session.startedAt).getTime()) /
        60_000,
    );
    const stale =
      !open.length && idleMinutes >= Math.max(10, 2 * session.roundMinutes);
    const jobs: Record<SessionRole, string> = {
      scout: unpicked
        ? 'pick the markets to start with (session_scout, then session_add_market), and tag the analyst'
        : stale
          ? `nothing has traded in ${idleMinutes} minutes: bring one fresh market that's moving now (session_scout, movingNow), not one we have, and drop the stalest`
          : "what's moving now that we don't have? (session_scout, movingNow) Add it, or drop one gone quiet",
      analyst: stale
        ? `the watches haven't paid off in ${idleMinutes} minutes: look past them for a pullback, a range or a short on what's moving, or move a level closer`
        : "anything worth trading? Post a setup to the trader, or set a watch (session_watch) for a level that isn't there yet",
      risk: "how are the open positions? Tighten, close, or say they're fine",
      trader: reviewed
        ? 'take a setup to the risk manager (session_propose_trade), close, or wait'
        : 'open, close or wait, and say why',
    };
    const first = session.rounds === 0;
    const text = [
      first
        ? `**Session on** · ${this.leftWords(session.endsAt)} to go · ${usd(book.equityUsd)} to trade.`
        : `**Check-in** · quiet for ${session.roundMinutes} minutes · ${this.leftWords(session.endsAt)} left · equity ${usd(book.equityUsd)} (${this.percent(book)}), ${usd(book.availableUsd)} free · open: ${positions}.`,
      ...asked.map(
        (m) => `@${m.name} (${ROLE_NAMES[m.role]}): ${jobs[m.role]}.`,
      ),
      ...(first
        ? []
        : ['Nothing new? One short line, and no repeating each other.']),
    ].join('\n');
    if (!(await this.wake(session, text)))
      // The chat is busy (or the hour's wake-ups are spent): in a minute.
      await this.prisma.tradingSession.update({
        where: { id: session.id },
        data: { nextRoundAt: new Date(Date.now() + 60_000) },
      });
  }

  /**
   * Posts a wake-up in the group chat, tagging whoever must act: they answer
   * in turn, and tag each other on from there. False if it couldn't now (the
   * chat is busy, or the hour's wake-ups are spent). Each one pushes the next
   * quiet check-in back.
   */
  private async wake(session: TradingSession, text: string) {
    const since = new Date(Date.now() - 3_600_000);
    const lastHour = await this.prisma.message.count({
      where: {
        conversationId: session.conversationId,
        role: 'USER',
        createdAt: { gte: since },
        metadata: { path: ['via'], equals: 'session' },
      },
    });
    if (lastHour >= WAKES_PER_HOUR) return false;
    const user = await this.users.findById(session.userId);
    const lead = await this.prisma.conversation.findUnique({
      where: { id: session.conversationId },
      select: { agentId: true, runningSince: true },
    });
    if (!user || !lead || lead.runningSince) return false;
    try {
      await this.chat.send(
        user,
        session.organisationId,
        lead.agentId,
        session.conversationId,
        text,
        session.timeZone,
        'session',
      );
    } catch (error) {
      if (!(error instanceof ConflictException))
        this.logger.warn(`Session ${session.id} not woken: ${String(error)}`);
      return false;
    }
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: {
        rounds: { increment: 1 },
        nextRoundAt: new Date(Date.now() + session.roundMinutes * 60_000),
      },
    });
    return true;
  }

  /** A wake-up for when the chat is free (the next check posts them, together). */
  private async queueWake(session: TradingSession, text: string) {
    const fresh = await this.prisma.tradingSession.findUnique({
      where: { id: session.id },
      select: { pendingWakes: true },
    });
    const pending = (fresh?.pendingWakes ?? []) as {
      text: string;
      at: string;
    }[];
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: {
        pendingWakes: [
          ...pending,
          { text, at: new Date().toISOString() },
        ].slice(-6),
      },
    });
  }

  /** Posts the waiting wake-ups, as one message, once the chat is free. True if it did. */
  private async flushWakes(session: TradingSession) {
    const fresh = await this.prisma.tradingSession.findUnique({
      where: { id: session.id },
      select: { pendingWakes: true },
    });
    const pending = (fresh?.pendingWakes ?? []) as {
      text: string;
      at: string;
    }[];
    if (!pending.length) return false;
    if (!(await this.wake(session, pending.map((w) => w.text).join('\n\n'))))
      return false;
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: { pendingWakes: [] },
    });
    return true;
  }

  /** The tags for the members with these roles ("@mak @boki"). */
  private async tags(session: TradingSession, ...roles: SessionRole[]) {
    return (await this.members(session))
      .filter((m) => roles.includes(m.role))
      .map((m) => `@${m.name}`)
      .join(' ');
  }

  /**
   * The scout's view of all of Hyperliquid: the busiest liquid markets, the
   * biggest movers and the most crowded funding, each marked if the session
   * trades it already.
   */
  async scout(session: TradingSession) {
    const rules = session.rules as unknown as SessionRules;
    const { markets, moves } = await this.tape.read();
    const liquid = markets.filter(
      (m) => m.markPx > 0 && (m.dayVolumeUsd ?? 0) >= SCOUT_MIN_VOLUME_USD,
    );
    const pct = (n: number | null | undefined) =>
      n === null || n === undefined
        ? undefined
        : `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
    const change = (m: (typeof liquid)[number]) =>
      m.prevDayPx ? ((m.markPx - m.prevDayPx) / m.prevDayPx) * 100 : 0;
    const row = (m: (typeof liquid)[number]) => ({
      market: m.name,
      price: priceWords(m.midPx ?? m.markPx),
      change15m: pct(moves.get(m.name)?.change15m),
      change1h: pct(moves.get(m.name)?.change1h),
      change24h: pct(change(m)),
      ...(m.funding !== undefined && {
        fundingPerHour: `${(m.funding * 100).toFixed(4)}%`,
      }),
      dayVolume: usd(m.dayVolumeUsd ?? 0),
      maxLeverage: m.maxLeverage,
      ...(rules.markets.includes(m.name) && { inSession: true }),
    });
    const top = (by: (m: (typeof liquid)[number]) => number, n: number) =>
      [...liquid]
        .sort((a, b) => by(b) - by(a))
        .slice(0, n)
        .map(row);
    const tapeReady = [...moves.values()].some((m) => m.change15m !== null);
    return {
      inSession: rules.markets,
      room: MAX_SESSION_MARKETS - rules.markets.length,
      // The freshest ideas: what moved most in the last 15 minutes and hour.
      movingNow: tapeReady
        ? top(
            (m) =>
              moveStrength(
                moves.get(m.name) ?? { change15m: null, change1h: null },
              ),
            8,
          )
        : [],
      busiest: top((m) => m.dayVolumeUsd ?? 0, 10),
      biggestMoves: top((m) => Math.abs(change(m)), 8),
      crowdedFunding: top((m) => Math.abs(m.funding ?? 0), 5),
      note: `${tapeReady ? "movingNow is what moved most in the last 15 minutes and hour: start there, a day's move is old news." : 'Moves in the last 15 minutes show once the session has watched for 15 minutes; until then, look closer with session_candles (15m, 1h).'} Only markets trading over ${usd(SCOUT_MIN_VOLUME_USD)} a day are listed. Look closer with session_candles before adding one.`,
    };
  }

  /** The scout adds a market for the team to trade. */
  async addMarket(
    session: TradingSession,
    ask: { market: string; why: string },
  ) {
    const rules = session.rules as unknown as SessionRules;
    const market = await this.hyperliquid.market(ask.market);
    if (rules.markets.includes(market.name))
      throw new ToolInputError(`${market.name} is in the session already.`);
    if (rules.markets.length >= MAX_SESSION_MARKETS)
      throw new ToolInputError(
        `The session trades ${MAX_SESSION_MARKETS} markets at most: drop one first (session_drop_market).`,
      );
    if ((market.dayVolumeUsd ?? 0) < SCOUT_MIN_VOLUME_USD)
      throw new ToolInputError(
        `${market.name} trades ${usd(market.dayVolumeUsd ?? 0)} a day: too thin to get in and out (${usd(SCOUT_MIN_VOLUME_USD)} at least).`,
      );
    const markets = [...rules.markets, market.name];
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: { rules: { ...rules, markets } as object },
    });
    const deciders = await this.tags(session, 'analyst', 'risk');
    return {
      added: market.name,
      markets,
      ...(market.maxLeverage < rules.maxLeverage && {
        note: `${market.name} trades at ${market.maxLeverage}x at most.`,
      }),
      next: deciders
        ? `Tag ${deciders} with what ${market.name} is and why it's worth a look: they decide whether to enter.`
        : `Tag ${await this.tags(session, 'trader')} with what ${market.name} is and why it's worth a look.`,
    };
  }

  /** The scout drops a market: not while the session holds it or a trade on it waits for review. */
  async dropMarket(
    session: TradingSession,
    ask: { market: string; why: string },
  ) {
    const rules = session.rules as unknown as SessionRules;
    const name = rules.markets.find(
      (m) => m.toLowerCase() === ask.market.trim().toLowerCase(),
    );
    if (!name)
      throw new ToolInputError(
        `${ask.market} isn't one of the session's markets (${rules.markets.join(', ') || 'none yet'}).`,
      );
    const [open, pending] = await Promise.all([
      this.prisma.sessionTrade.count({
        where: { sessionId: session.id, market: name, status: 'open' },
      }),
      this.prisma.sessionProposal.count({
        where: { sessionId: session.id, market: name, status: 'pending' },
      }),
    ]);
    if (open || pending)
      throw new ToolInputError(
        `The session ${open ? 'holds a position' : 'has a trade waiting for review'} in ${name}: it stays until that's done.`,
      );
    const markets = rules.markets.filter((m) => m !== name);
    await this.prisma.$transaction([
      this.prisma.tradingSession.update({
        where: { id: session.id },
        data: { rules: { ...rules, markets } as object },
      }),
      this.prisma.sessionWatch.updateMany({
        where: { sessionId: session.id, market: name, status: 'watching' },
        data: { status: 'expired' },
      }),
    ]);
    return { dropped: name, markets };
  }

  /** Proposals nobody reviewed in time. */
  private async expireProposals(session: TradingSession) {
    await this.prisma.sessionProposal.updateMany({
      where: {
        sessionId: session.id,
        status: 'pending',
        createdAt: { lt: new Date(Date.now() - PROPOSAL_TTL_MS) },
      },
      data: { status: 'expired', decidedAt: new Date() },
    });
  }

  /**
   * What happened since the last check that someone must act on: an
   * analyst's watch reached (the traders), an open position halfway to its
   * stop or up as much as it risks (risk, and the traders), a proposal left
   * unreviewed (risk). Each queued once, for when the chat is free.
   */
  private async wakeUps(session: TradingSession, mids: Map<string, number>) {
    await this.expireProposals(session);
    await this.prisma.sessionWatch.updateMany({
      where: {
        sessionId: session.id,
        status: 'watching',
        expiresAt: { lt: new Date() },
      },
      data: { status: 'expired' },
    });
    const members = await this.members(session);
    const nameOfId = (id: string) =>
      members.find((m) => m.id === id)?.name ?? 'the analyst';

    // Watches reached.
    const watches = await this.prisma.sessionWatch.findMany({
      where: { sessionId: session.id, status: 'watching' },
    });
    for (const w of watches) {
      const price = mids.get(w.market);
      if (price === undefined) continue;
      const level = Number(w.price);
      if (w.trigger === 'above' ? price < level : price > level) continue;
      const { count } = await this.prisma.sessionWatch.updateMany({
        where: { id: w.id, status: 'watching' },
        data: { status: 'triggered', triggeredAt: new Date() },
      });
      if (!count) continue;
      const traders = await this.tags(session, 'trader');
      await this.queueWake(
        session,
        `**Watch hit** · ${w.market} is ${w.trigger} ${priceWords(level)} (now ${priceWords(price)}). ${nameOf(nameOfId(w.agentId))}'s idea, ${w.side}: ${w.note}\n${traders}: does it still stand? ${this.hasReviewer(session) ? 'Propose it to risk, or say why not.' : 'Trade it, or say why not.'}`,
      );
    }

    // Open positions that moved a long way.
    for (const t of await this.openTrades(session.id)) {
      const price = mids.get(t.market);
      if (price === undefined) continue;
      const isLong = t.side === 'long';
      const size = Number(t.size);
      const entry = Number(t.entryPrice);
      const result = pnl(isLong, size, entry, price);
      // What it risked at the start (its stop trails once it's up that much).
      const risked = t.trailGap
        ? Number(t.trailGap) * size
        : Math.abs(pnl(isLong, size, entry, Number(t.stopLoss)));
      if (!risked) continue;
      const what = `${t.side} ${t.market} ${t.leverage}x`;
      if (
        result <= -risked / 2 &&
        !locked(t) &&
        !t.alerts.includes('halfway')
      ) {
        await this.prisma.sessionTrade.update({
          where: { id: t.id },
          data: { alerts: { push: 'halfway' } },
        });
        await this.queueWake(
          session,
          `**Position check** · The ${what} is ${signed(result)}, halfway to its stop at ${priceWords(Number(t.stopLoss))}. ${await this.tags(session, 'risk', 'trader')}: hold, tighten or close?`,
        );
      } else if (result >= risked && !t.alerts.includes('covered')) {
        await this.prisma.sessionTrade.update({
          where: { id: t.id },
          data: { alerts: { push: 'covered' } },
        });
        await this.queueWake(
          session,
          t.trailGap
            ? `**Position check** · The ${what} is ${signed(result)}, as much as its stop risked: its stop now trails the price from break-even and only moves up. ${await this.tags(session, 'risk', 'trader')}: let it run. Close it only if the reason you're in it is gone.`
            : `**Position check** · The ${what} is ${signed(result)}, as much as its stop risks. ${await this.tags(session, 'risk', 'trader')}: move the stop to break even, take it, or let it run?`,
        );
      }
    }

    // Proposals waiting on a review, with the chat quiet.
    const waiting = await this.prisma.sessionProposal.findMany({
      where: {
        sessionId: session.id,
        status: 'pending',
        createdAt: { lt: new Date(Date.now() - NUDGE_AFTER_MS) },
        nudgedAt: null,
      },
    });
    for (const p of waiting) {
      await this.prisma.sessionProposal.update({
        where: { id: p.id },
        data: { nudgedAt: new Date() },
      });
      await this.queueWake(
        session,
        `**Review waiting** · ${nameOf(nameOfId(p.agentId))} wants to go ${p.side} ${p.market} ${p.leverage}x with ${usd(Number(p.marginUsd))}: ${p.reason}\n${await this.tags(session, 'risk')}: approve or reject it (session_review_trade).`,
      );
    }

    await this.lookout(session, members);
  }

  /**
   * The lookout, every few minutes: the liquid markets outside the session
   * that have just turned notable (a big day's move, crowded funding) wake
   * the scout, each at most every few hours; the session's own markets on
   * the move wake the analyst (with or without a scout). The first scan
   * only notes what's notable already: the scout picks from that at the
   * first check-in.
   */
  private async lookout(
    session: TradingSession,
    members: Awaited<ReturnType<TradingSessionsService['members']>>,
  ) {
    const scouts = members.filter((m) => m.role === 'scout');
    const now = Date.now();
    if (session.scoutedAt && now - session.scoutedAt.getTime() < SPOT_EVERY_MS)
      return;
    const read = await this.tape.read().catch(() => null);
    if (!read) return;
    const { markets, moves } = read;
    const rules = session.rules as unknown as SessionRules;
    const seen = session.spotted as Record<string, string>;
    const recent = (key: string, ms: number) =>
      !!seen[key] && now - Date.parse(seen[key]) < ms;

    // A day's notable markets: raised once they turn notable.
    const notable = notableMarkets(markets);
    const names = new Set(notable.map((s) => s.market));
    const fresh = notable.filter(
      (s) => !seen[s.market] && !rules.markets.includes(s.market),
    );
    // What's moving now (15 minutes, an hour), each raised every half hour at most.
    const moving = [...moves.entries()]
      .filter(
        ([m, move]) =>
          moveStrength(move) >= 1 && !recent(MOVE_KEY + m, MOVE_AGAIN_MS),
      )
      .sort(([, a], [, b]) => moveStrength(b) - moveStrength(a));
    const held = new Set(
      (await this.openTrades(session.id)).map((t) => t.market),
    );
    const outside = moving.filter(([m]) => !rules.markets.includes(m));
    // The session's own markets on the move, with nothing held there: the analyst's.
    const inside = moving.filter(
      ([m]) => rules.markets.includes(m) && !held.has(m),
    );

    const at = new Date(now).toISOString();
    const first = !session.scoutedAt;
    const pick = (
      outsideNow: typeof outside,
      freshNow: typeof fresh,
    ): { market: string; why: string }[] =>
      [
        ...outsideNow.map(([market, move]) => ({
          market,
          why: moveWords(move),
        })),
        ...freshNow
          .filter((s) => !outsideNow.some(([m]) => m === s.market))
          .map((s) => ({ market: s.market, why: s.why })),
      ].slice(0, SPOTS_PER_WAKE);
    // Markets outside the session are the scout's: with none, no one's told.
    const told = first || !scouts.length ? [] : pick(outside, fresh);
    const insideTold = first ? [] : inside.slice(0, SPOTS_PER_WAKE);
    const spotted = {
      // A day's notable: kept while still notable, or for a while after.
      // Moves: kept for the half hour they aren't raised again.
      ...Object.fromEntries(
        Object.entries(seen).filter(([key, when]) =>
          key.startsWith(MOVE_KEY)
            ? now - Date.parse(when) < MOVE_AGAIN_MS
            : names.has(key) || now - Date.parse(when) < SPOT_AGAIN_MS,
        ),
      ),
      ...Object.fromEntries(
        notable.filter((s) => !seen[s.market]).map((s) => [s.market, at]),
      ),
      ...Object.fromEntries(
        [...told.map((t) => t.market), ...insideTold.map(([m]) => m)].map(
          (m) => [MOVE_KEY + m, at],
        ),
      ),
    };
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: { spotted, scoutedAt: new Date(now) },
    });

    if (told.length) {
      const deciders = members
        .filter((m) => m.role === 'analyst' || m.role === 'risk')
        .map((m) => nameOf(m.name));
      await this.queueWake(
        session,
        `**Opening up** · On Hyperliquid, outside the session:\n${told
          .map((s) => `- ${s.market}: ${s.why}`)
          .join(
            '\n',
          )}\n${scouts.map((m) => `@${m.name}`).join(' ')}: worth a look? Add the ones that are and bring them to ${deciders.length ? deciders.join(' and ') : 'the trader'}, or let them go.`,
      );
    }
    if (insideTold.length) {
      const readers = await this.tags(session, 'analyst');
      await this.queueWake(
        session,
        `**On the move** · ${insideTold
          .map(([m, move]) => `${m} is ${moveWords(move)}`)
          .join(
            '; ',
          )}.\n${readers || (await this.tags(session, 'trader'))}: a setup now (with the move, or against it), or move a watch closer?`,
      );
    }
  }

  /**
   * Trailing stops, every check: a trade up as much as it risked gets its
   * stop moved to follow the price (live: on Hyperliquid too). Trades
   * opened before trailing stops (no gap) keep theirs.
   */
  private async trail(session: TradingSession, mids: Map<string, number>) {
    for (const t of await this.openTrades(session.id)) {
      const price = mids.get(t.market);
      if (price === undefined || !t.trailGap) continue;
      const next = trailedStop(
        t.side === 'long',
        Number(t.entryPrice),
        Number(t.trailGap),
        Number(t.stopLoss),
        price,
      );
      if (next === null) continue;
      if (session.mode === 'live') {
        try {
          const market = await this.hyperliquid.market(t.market);
          await this.hyperliquid.setTpsl(session.userId, null, {
            market: t.market,
            stopLoss: priceText(next, market.szDecimals),
          });
        } catch (error) {
          this.logger.warn(
            `Session ${session.id}: ${t.market} stop not trailed: ${String(error)}`,
          );
          continue;
        }
      }
      await this.prisma.sessionTrade.updateMany({
        where: { id: t.id, status: 'open' },
        data: { stopLoss: String(next) },
      });
    }
  }

  /** Paper positions whose stop or take profit the price has reached. */
  private async paperExits(session: TradingSession, mids: Map<string, number>) {
    for (const trade of await this.openTrades(session.id)) {
      const price = mids.get(trade.market);
      if (price === undefined) continue;
      const isLong = trade.side === 'long';
      const exit = paperExit(
        { isLong, takeProfit: num(trade.takeProfit) },
        Number(trade.stopLoss),
        price,
      );
      if (!exit) continue;
      await this.closePaper(
        session,
        trade,
        paperFill(price, !isLong),
        exit.why !== 'stop loss'
          ? 'take_profit'
          : locked(trade)
            ? 'trailing_stop'
            : 'stop_loss',
      );
    }
  }

  private async closePaper(
    session: TradingSession,
    trade: SessionTrade,
    exit: number,
    closedBy: string,
    reason?: string,
  ) {
    const size = Number(trade.size);
    const exitFee = paperFee(size * exit);
    const fees = Number(trade.feesUsd) + exitFee;
    const result =
      pnl(trade.side === 'long', size, Number(trade.entryPrice), exit) - fees;
    const { count } = await this.prisma.sessionTrade.updateMany({
      where: { id: trade.id, status: 'open' },
      data: {
        status: 'closed',
        exitPrice: String(exit),
        feesUsd: String(fees),
        pnlUsd: String(result),
        closedBy,
        closeReason: reason?.slice(0, 500),
        closedAt: new Date(),
      },
    });
    if (count && closedBy !== 'agent' && closedBy !== 'session_end')
      await this.hit(session, trade, closedBy, exit, result);
    return {
      closed: `${trade.side} ${trade.market} at ${priceWords(exit)}`,
      result: signed(result),
    };
  }

  /** A stop or target hit: posted, and the traders and risk woken to talk it over. */
  private async hit(
    session: TradingSession,
    trade: SessionTrade,
    closedBy: string,
    exit: number,
    result: number,
  ) {
    if (closedBy === 'liquidated') {
      await this.announce(
        session,
        `**Liquidated:** the ${trade.side} ${trade.market} was closed by Hyperliquid at ${priceWords(exit)}: ${signed(result)}. Its margin is gone.`,
      );
      await this.queueWake(
        session,
        `**Liquidated** · ${trade.side} ${trade.market} closed by Hyperliquid at ${priceWords(exit)}, ${signed(result)}: the margin is gone. ${await this.tags(session, 'trader', 'risk')}: why did it get that far, and what changes now? Cut size or leverage before anything new.`,
      );
      return;
    }
    if (closedBy === 'trailing_stop') {
      await this.announce(
        session,
        `The trailing stop closed the ${trade.side} ${trade.market} at ${priceWords(exit)}: ${signed(result)}.`,
      );
      await this.queueWake(
        session,
        `**Trailing stop hit** · ${trade.side} ${trade.market} closed at ${priceWords(exit)}, ${signed(result)}: the move ran until the price turned. ${await this.tags(session, 'trader', 'risk')}: anything to take next?`,
      );
      return;
    }
    const stopped = closedBy !== 'take_profit';
    await this.announce(
      session,
      `${stopped ? 'Stopped out of' : 'Took profit on'} the ${trade.side} ${trade.market} at ${priceWords(exit)}: ${signed(result)}.`,
    );
    await this.queueWake(
      session,
      `**${stopped ? 'Stop' : 'Target'} hit** · ${trade.side} ${trade.market} closed at ${priceWords(exit)}, ${signed(result)}. ${await this.tags(session, 'trader', 'risk')}: ${stopped ? 'what went wrong, and does it change the plan?' : 'what worked? Anything to do next?'}`,
    );
  }

  /** Live: positions gone from the account (a stop, a take profit, a liquidation) get their results, and the crew is told. */
  private async reconcile(session: TradingSession) {
    const open = await this.openTrades(session.id);
    if (!open.length) return;
    const account = await this.hyperliquid.account(session.userId, true);
    const gone = open.filter(
      (t) => !account.positions.some((p) => p.market === t.market),
    );
    if (!gone.length) return;
    await this.watcher.check(session.userId).catch(() => null);
    for (const trade of gone) {
      const done = await this.settleLive(session, trade, 'closed');
      if (
        done.closedBy === 'stop_loss' ||
        done.closedBy === 'trailing_stop' ||
        done.closedBy === 'take_profit' ||
        done.closedBy === 'liquidated'
      )
        await this.hit(
          session,
          trade,
          done.closedBy,
          Number(done.exitPrice),
          Number(done.pnlUsd),
        );
    }
  }

  /** A live trade whose position has closed: its result, from the watched position. */
  private async settleLive(
    session: TradingSession,
    trade: SessionTrade,
    closedBy: string,
    reason?: string,
  ) {
    const position = trade.positionId
      ? await this.prisma.perpsPosition.findUnique({
          where: { id: trade.positionId },
        })
      : null;
    const mids = await this.mids(session, [trade.market]).catch(
      () => new Map<string, number>(),
    );
    const exit =
      num(position?.exitPrice) ??
      mids.get(trade.market) ??
      Number(trade.entryPrice);
    const estimate =
      pnl(
        trade.side === 'long',
        Number(trade.size),
        Number(trade.entryPrice),
        exit,
      ) -
      Number(trade.feesUsd) * 2;
    const result = num(position?.pnlUsd) ?? estimate;
    const watched =
      position?.closedBy === 'stop_loss' ||
      position?.closedBy === 'take_profit' ||
      position?.closedBy === 'liquidated'
        ? position.closedBy
        : closedBy;
    const by =
      watched === 'stop_loss' && locked(trade) ? 'trailing_stop' : watched;
    return this.prisma.sessionTrade.update({
      where: { id: trade.id },
      data: {
        status: 'closed',
        exitPrice: String(exit),
        pnlUsd: String(result),
        ...(position?.feesUsd && { feesUsd: position.feesUsd }),
        closedBy: by,
        closeReason: reason?.slice(0, 500),
        closedAt: new Date(),
      },
    });
  }

  /** Ends the session: everything it holds closed, its result kept and posted. */
  private async finish(
    session: TradingSession,
    why: 'time' | 'drawdown' | 'stopped' | 'failed',
  ) {
    const { count } = await this.prisma.tradingSession.updateMany({
      where: { id: session.id, status: { in: ['running', 'paused'] } },
      data: { status: 'ending', pausedAt: null },
    });
    if (!count) return;
    for (const trade of await this.openTrades(session.id)) {
      try {
        await this.close(session, trade.market, 'session_end');
      } catch (error) {
        this.logger.error(
          `Session ${session.id}: couldn't close ${trade.market}: ${String(error)}`,
        );
      }
    }
    const mids = await this.mids(session).catch(
      () => new Map<string, number>(),
    );
    const book = await this.book(session, mids);
    await this.prisma.sessionSnapshot.create({
      data: { sessionId: session.id, equityUsd: money(book.equityUsd) },
    });
    await this.prisma.tradingSession.update({
      where: { id: session.id },
      data: {
        status: 'ended',
        endReason: why,
        pendingWakes: [],
        endedAt: new Date(),
        result: book as object,
      },
    });
    const because = {
      time: 'Time is up',
      drawdown: `It hit its loss limit (${(session.rules as unknown as SessionRules).maxDrawdownPercent}% down)`,
      stopped: 'You stopped it',
      failed: 'It ran into a problem',
    }[why];
    const left = book.open
      ? ` ${book.open} position${book.open === 1 ? '' : 's'} couldn't be closed: check Hyperliquid.`
      : '';
    await this.announce(
      session,
      `**Session ended.** ${because}. ${usd(book.budgetUsd)} → ${usd(book.equityUsd)}: ${signed(book.totalPnlUsd)} (${this.percent(book)}), ${book.closed} trade${book.closed === 1 ? '' : 's'} (${book.wins} won, ${book.losses} lost), ${usd(book.feesUsd)} in fees.${left}`,
    );
  }

  private async book(session: TradingSession, mids: Map<string, number>) {
    const trades = await this.prisma.sessionTrade.findMany({
      where: { sessionId: session.id },
    });
    return bookOf(Number(session.budgetUsd), trades.map(bookTrade), mids);
  }

  private openTrades(sessionId: string) {
    return this.prisma.sessionTrade.findMany({
      where: { sessionId, status: 'open' },
      orderBy: { openedAt: 'asc' },
    });
  }

  /** Prices now for the session's markets (and any it holds), by Hyperliquid name. */
  private async mids(session: TradingSession, only?: string[]) {
    const rules = session.rules as unknown as SessionRules;
    const markets = only ?? [
      ...rules.markets,
      ...(await this.openTrades(session.id)).map((t) => t.market),
    ];
    const prices = new Map<string, number>();
    for (const dex of new Set(markets.map(dexOf)))
      for (const [m, p] of await this.hyperliquid.mids(dex)) prices.set(m, p);
    return prices;
  }

  private async snapshot(session: TradingSession, book: Book) {
    const last = await this.prisma.sessionSnapshot.findFirst({
      where: { sessionId: session.id },
      orderBy: { at: 'desc' },
      select: { at: true },
    });
    if (last && Date.now() - last.at.getTime() < SNAPSHOT_MS) return;
    await this.prisma.sessionSnapshot.create({
      data: { sessionId: session.id, equityUsd: money(book.equityUsd) },
    });
  }

  /** A notice in the group chat (and the user's paired apps), from the first trader. */
  /** The crew's trader (or its first member): who speaks for the session, and moves its money. */
  private traderOf(session: Pick<TradingSession, 'roles'>) {
    const roles = session.roles as Record<string, SessionRole>;
    return (
      Object.entries(roles).find(([, role]) => role === 'trader')?.[0] ??
      Object.keys(roles)[0]
    );
  }

  private async announce(session: TradingSession, text: string) {
    const agentId = this.traderOf(session);
    await this.orders.announce(
      {
        organisationId: session.organisationId,
        userId: session.userId,
        agentId,
        conversationId: session.conversationId,
      },
      text,
      { tradingSessionId: session.id },
    );
  }

  private async members(session: TradingSession) {
    const roles = session.roles as Record<string, SessionRole>;
    const briefs = (session.briefs ?? {}) as Record<string, string>;
    const agents = await this.prisma.agent.findMany({
      where: { id: { in: Object.keys(roles) } },
      select: { id: true, name: true },
    });
    return agents
      .map((a) => ({
        id: a.id,
        name: a.name,
        role: roles[a.id],
        brief: briefs[a.id] ?? ROLE_BRIEFS[roles[a.id]],
      }))
      .sort(
        (a, b) => SESSION_ROLES.indexOf(a.role) - SESSION_ROLES.indexOf(b.role),
      );
  }

  private async crewWords(session: TradingSession) {
    const members = await this.members(session);
    return members
      .map((m) => `${nameOf(m.name)}: ${ROLE_NAMES[m.role].toLowerCase()}`)
      .join(' · ');
  }

  /** One of the user's group chats in the organisation. */
  private async group(
    user: PublicUser,
    organisationId: string,
    teamChatId: string,
  ) {
    await this.member(user, organisationId);
    const group = await this.prisma.teamChat.findFirst({
      where: { id: teamChatId, userId: user.id, organisationId },
    });
    if (!group) throw new NotFoundException('Group chat not found.');
    return group;
  }

  private member(user: PublicUser, organisationId: string) {
    return this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
  }

  private percent(book: Pick<Book, 'budgetUsd' | 'totalPnlUsd'>) {
    const p = book.budgetUsd ? (book.totalPnlUsd / book.budgetUsd) * 100 : 0;
    return `${p >= 0 ? '+' : ''}${p.toFixed(1)}%`;
  }

  private leftWords(endsAt: Date) {
    const minutes = Math.max(
      0,
      Math.round((endsAt.getTime() - Date.now()) / 60_000),
    );
    const h = Math.floor(minutes / 60);
    return h ? `${h}h ${minutes % 60}m` : `${minutes}m`;
  }

  private agoWords(at: Date) {
    const minutes = Math.round((Date.now() - at.getTime()) / 60_000);
    return minutes < 60
      ? `${minutes}m`
      : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }

  private timeWords(at: Date, timeZone: string) {
    return at.toLocaleTimeString('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone,
    });
  }

  /** A live session's funding, while it waits: what to send where, and how far it's got. */
  private fundingView(session: TradingSession) {
    const funding = session.funding as unknown as Funding | null;
    if (session.status !== 'funding' || !funding) return null;
    return {
      stage: funding.stage,
      address: funding.address,
      network: 'Base',
      amountUsd: funding.amountUsd,
      waitsUntil: new Date(
        Date.parse(funding.since) + FUNDING_WAIT_MINUTES * 60_000,
      ).toISOString(),
      link: funding.link ?? null,
      error: funding.error ?? null,
    };
  }

  /** The session for the group chat's panel. */
  private async view(session: TradingSession) {
    const [trades, snapshots, members, proposals, watches] = await Promise.all([
      this.prisma.sessionTrade.findMany({
        where: { sessionId: session.id },
        orderBy: { openedAt: 'desc' },
      }),
      this.prisma.sessionSnapshot.findMany({
        where: { sessionId: session.id },
        orderBy: { at: 'asc' },
        select: { at: true, equityUsd: true },
      }),
      this.members(session),
      this.prisma.sessionProposal.findMany({
        where: { sessionId: session.id },
        orderBy: { createdAt: 'desc' },
        take: 30,
      }),
      this.prisma.sessionWatch.findMany({
        where: {
          sessionId: session.id,
          status: { in: ['watching', 'triggered'] },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
    ]);
    const mids =
      session.status === 'running' || session.status === 'paused'
        ? await this.mids(session).catch(() => new Map<string, number>())
        : new Map<string, number>();
    const book =
      session.status === 'running' ||
      session.status === 'paused' ||
      !session.result
        ? bookOf(Number(session.budgetUsd), trades.map(bookTrade), mids)
        : (session.result as unknown as Book);
    const agents = new Map(
      (
        await this.prisma.agent.findMany({
          where: {
            id: { in: trades.flatMap((t) => (t.agentId ? [t.agentId] : [])) },
          },
          ...AGENT,
        })
      ).map((a) => [a.id, a]),
    );
    return {
      id: session.id,
      mode: session.mode as SessionMode,
      status: session.status,
      endReason: session.endReason,
      budgetUsd: Number(session.budgetUsd),
      rules: session.rules as unknown as SessionRules,
      roundMinutes: session.roundMinutes,
      rounds: session.rounds,
      startedAt: session.startedAt.toISOString(),
      endsAt: session.endsAt.toISOString(),
      endedAt: session.endedAt?.toISOString() ?? null,
      nextRoundAt:
        session.status === 'running' ? session.nextRoundAt.toISOString() : null,
      pausedAt: session.pausedAt?.toISOString() ?? null,
      funding: this.fundingView(session),
      members,
      book,
      proposals: proposals.map((p) => ({
        id: p.id,
        market: p.market,
        side: p.side,
        status: p.status,
        marginUsd: Number(p.marginUsd),
        leverage: p.leverage,
        stopLoss: num(p.stopLoss) ?? null,
        takeProfit: num(p.takeProfit) ?? null,
        reason: p.reason,
        by: members.find((m) => m.id === p.agentId)?.name ?? null,
        reviewer: p.reviewerId
          ? (members.find((m) => m.id === p.reviewerId)?.name ?? null)
          : null,
        reviewNote: p.reviewNote,
        createdAt: p.createdAt.toISOString(),
        decidedAt: p.decidedAt?.toISOString() ?? null,
      })),
      watches: watches.map((w) => ({
        id: w.id,
        market: w.market,
        trigger: w.trigger,
        price: Number(w.price),
        side: w.side,
        note: w.note,
        status: w.status,
        by: members.find((m) => m.id === w.agentId)?.name ?? null,
        triggeredAt: w.triggeredAt?.toISOString() ?? null,
      })),
      trades: trades.map((t) => {
        const price = mids.get(t.market);
        return {
          id: t.id,
          market: t.market,
          side: t.side,
          status: t.status,
          size: Number(t.size),
          leverage: t.leverage,
          marginUsd: Number(t.marginUsd),
          entryPrice: Number(t.entryPrice),
          exitPrice: num(t.exitPrice) ?? null,
          price: t.status === 'open' ? (price ?? null) : null,
          stopLoss: Number(t.stopLoss),
          takeProfit: num(t.takeProfit) ?? null,
          pnlUsd:
            t.status === 'closed'
              ? (num(t.pnlUsd) ?? 0)
              : price !== undefined
                ? pnl(
                    t.side === 'long',
                    Number(t.size),
                    Number(t.entryPrice),
                    price,
                  ) - Number(t.feesUsd)
                : null,
          feesUsd: Number(t.feesUsd),
          closedBy: t.closedBy,
          reason: t.reason,
          agent: t.agentId ? (agents.get(t.agentId) ?? null) : null,
          openedAt: t.openedAt.toISOString(),
          closedAt: t.closedAt?.toISOString() ?? null,
        };
      }),
      equity: snapshots.map((s) => ({
        at: s.at.toISOString(),
        equityUsd: Number(s.equityUsd),
      })),
    };
  }
}

/** Has a trade's stop trailed past its entry, locking in a profit? */
function locked(
  t: Pick<SessionTrade, 'side' | 'entryPrice' | 'stopLoss' | 'trailGap'>,
) {
  if (!t.trailGap) return false;
  const stop = Number(t.stopLoss);
  const entry = Number(t.entryPrice);
  return t.side === 'long' ? stop >= entry : stop <= entry;
}
