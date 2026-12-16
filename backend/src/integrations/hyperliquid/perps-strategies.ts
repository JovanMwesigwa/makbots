import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PerpsStrategy } from '../../generated/prisma/client.js';
import { inngest } from '../../inngest/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import { ToolInputError } from '../integration-tools.js';
import { dexOf, priceWords, usd } from './hyperliquid-markets.js';
import { tradeLink } from './hyperliquid-network.js';
import { walletNetworkNamed } from '../wallet/wallet-network.js';
import { Hyperliquid, VENUE } from './hyperliquid.service.js';
import { PerpsRulesService } from './perps-rules.service.js';
import {
  firstStop,
  MAX_WAIT_DAYS,
  paperExit,
  pnl,
  strategyProblems,
  trail,
  triggered,
  type StrategyInput,
} from './perps-strategy.js';
import { PerpsWatcher } from './perps-watch.js';

export const PERPS_STRATEGIES = 'perps/strategies';

/** How often a user's strategies are checked against the price. */
export const STRATEGY_TICK_MS = 15_000;
/** …and again after Hyperliquid couldn't be reached. */
export const STRATEGY_RETRY_MS = 60_000;

/** Statuses still checked: waiting for the trigger, or filled and managed. */
const LIVE = ['active', 'open'];

export interface StrategyCheck {
  userId: string;
  /** When to check (ISO). */
  at: string;
}

/** What a strategy is, as set up: stored on its approval, and the row's source. */
export interface StrategyApproval {
  venue: typeof VENUE;
  venueName: 'Hyperliquid';
  strategy: StrategyInput & { expiresAt: string };
  /** The strategy in words, one per line: for the card. */
  words: string[];
}

type Target = Pick<
  PerpsStrategy,
  'organisationId' | 'userId' | 'agentId' | 'conversationId'
>;

/** The tools whose answers carry trade ideas a card can start. */
/** Which idea on which card: its reply, its tool call, its id. */
export interface IdeaPick {
  messageId: string;
  toolCallId: string;
  ideaId: string;
}

/** The margin a trade the user starts themselves takes: isolated, so it can lose at most what it holds. */
const USER_MARGIN = 'isolated' as const;
/** Room on top of an idea's margin, for fees and the move to its trigger. */
const MARGIN_ROOM = 1.05;
/** Circle's fee and rounding, on top of what a deposit must bring. */
const FEE_ROOM_USD = 0.5;
/** The least a top-up asks for. */
const MIN_TOP_UP_USD = 2;
const NO_WALLET =
  "There's no wallet yet: set one up under Apps → Wallet, then try again.";

const IDEA_TOOLS = [
  'tool-hyperliquid_find_ideas',
  'tool-hyperliquid_opportunities',
];

/** A saved find-ideas (or opportunities) call in a reply, as far as starting an idea needs it. */
interface IdeasPart {
  type?: string;
  toolCallId?: string;
  state?: string;
  output?: {
    ideas?: (Pick<
      StrategyInput,
      | 'market'
      | 'side'
      | 'trigger'
      | 'triggerPrice'
      | 'sizeUsd'
      | 'leverage'
      | 'expiresInHours'
    > & { id: string; stopLoss: string; takeProfit: string })[];
  };
}

/** On a STRATEGY_TICK_MS grid, so two plans (two strategies set up) land on one check. */
export const nextTick = (now = Date.now(), every = STRATEGY_TICK_MS) =>
  new Date((Math.floor(now / every) + 1) * every).toISOString();

const num = (text: string | null | undefined) =>
  text === null || text === undefined ? undefined : Number(text);

/** A price as Hyperliquid takes it: five significant figures at most. */
const priceOf = (n: number) => String(Number(n.toPrecision(5)));

/** A strategy in words, one per line. */
export function strategyWords(s: StrategyApproval['strategy']): string[] {
  const move = s.trigger === 'above' ? 'rises to' : 'falls to';
  return [
    `When ${s.market} ${move} ${priceWords(Number(s.triggerPrice))} or ${s.trigger}: open a ${s.side} worth ${usd(Number(s.sizeUsd))} at ${s.leverage}x`,
    ...(s.stopLoss ? [`Stop loss: ${priceWords(Number(s.stopLoss))}`] : []),
    ...(s.trailPercent
      ? [`Trailing stop: ${s.trailPercent}% behind the best price`]
      : []),
    ...(s.takeProfit
      ? [`Take profit: ${priceWords(Number(s.takeProfit))}`]
      : []),
    `Waits until ${new Date(s.expiresAt).toUTCString().replace(/:\d\d GMT$/, ' UTC')}`,
    s.paper
      ? 'Paper: nothing is placed; filled on paper at the mid price, results before fees'
      : 'Live: placed on Hyperliquid when it fires, checked against the rules then',
  ];
}

/**
 * Hands strategy checks to Inngest (`perps-strategies`): each check plans
 * the next while the user has live strategies. Tests replace it.
 */
@Injectable()
export class PerpsStrategyQueue {
  async plan(check: StrategyCheck): Promise<void> {
    await inngest.send({
      id: `perps-strategies-${check.userId}-${check.at}`,
      name: PERPS_STRATEGIES,
      data: check,
    });
  }
}

/**
 * Rule-based strategies agents set up for the user (perps-strategy.ts):
 * waiting for a price, then opened by code within the rules, with a
 * trailing stop moved as the price goes, or filled on paper. Each step
 * is announced in the agent's chat (and the user's notifier apps) in words
 * written here, not by the model.
 */
@Injectable()
export class PerpsStrategies {
  private readonly logger = new Logger(PerpsStrategies.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hyperliquid: Hyperliquid,
    private readonly rules: PerpsRulesService,
    private readonly watcher: PerpsWatcher,
    private readonly orders: TradeOrdersService,
    private readonly queue: PerpsStrategyQueue,
  ) {}

  /** A strategy the agent asks for, checked now (the price, the rules, the account if live): what to start or approve. */
  async review(
    userId: string,
    agentId: string,
    input: StrategyInput,
    /** The user starts it themselves (a card's tap): checked as theirs, not against the agent's rules. */
    byUser = false,
  ): Promise<{ input: StrategyApproval; title: string; detail: string }> {
    const market = await this.hyperliquid.market(input.market);
    const price = market.midPx ?? market.markPx;
    const leverage = Math.floor(input.leverage);
    const strategy: StrategyInput = {
      ...input,
      market: market.name,
      leverage,
      paper: input.paper === true,
    };
    const problems = strategyProblems(strategy, price);
    if (leverage > market.maxLeverage)
      problems.push(
        `${market.name} allows at most ${market.maxLeverage}x leverage.`,
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} Nothing was set up.`);
    const level = Number(strategy.triggerPrice);
    if (!strategy.paper) {
      const stop = firstStop(
        {
          isLong: strategy.side === 'long',
          stopLoss: num(strategy.stopLoss),
          trailPercent: strategy.trailPercent,
        },
        level,
      );
      // As if it opened at the level now: the rules, the market and the margin.
      try {
        await this.hyperliquid.checkOpen(
          userId,
          byUser ? null : agentId,
          {
            ...(byUser && { marginMode: USER_MARGIN }),
            market: market.name,
            side: strategy.side,
            sizeUsd: strategy.sizeUsd,
            leverage,
            limitPrice: strategy.triggerPrice,
            takeProfit: strategy.takeProfit,
            stopLoss: stop === undefined ? undefined : priceOf(stop),
          },
          true,
        );
      } catch (error) {
        if (error instanceof ToolInputError)
          throw new ToolInputError(
            error.message.replace(
              / Nothing was opened\.$/,
              ' Nothing was set up.',
            ),
          );
        throw error;
      }
    }
    const hours = strategy.expiresInHours ?? MAX_WAIT_DAYS * 24;
    const full = {
      ...strategy,
      expiresAt: new Date(Date.now() + hours * 3_600_000).toISOString(),
    };
    const words = strategyWords(full);
    return {
      input: { venue: VENUE, venueName: 'Hyperliquid', strategy: full, words },
      title: `${full.paper ? 'Paper strategy' : 'Strategy'}: ${full.side} ${market.name} ${full.trigger} ${priceWords(level)}`,
      detail: words.join('\n'),
    };
  }

  /** Starts a strategy (on autopilot, or approved): it waits for its trigger, checked every few seconds. */
  async start(target: Target, approved: StrategyApproval, byUser = false) {
    const s = approved.strategy;
    const row = await this.prisma.perpsStrategy.create({
      data: {
        organisationId: target.organisationId,
        userId: target.userId,
        agentId: target.agentId,
        conversationId: target.conversationId,
        venue: VENUE,
        market: s.market,
        side: s.side,
        trigger: s.trigger,
        triggerPrice: s.triggerPrice,
        sizeUsd: s.sizeUsd,
        leverage: s.leverage,
        takeProfit: s.takeProfit ?? null,
        stopLoss: s.stopLoss ?? null,
        trailPercent: s.trailPercent ?? null,
        paper: s.paper === true,
        byUser,
        expiresAt: new Date(s.expiresAt),
      },
    });
    await this.queue.plan({ userId: target.userId, at: nextTick() });
    return {
      status: 'active',
      strategyId: row.id,
      strategy: strategyWords(s),
      note: "makbots checks the price every 15 seconds and acts on it in code: you'll post in this chat when it fires, fills or closes. Cancel it with hyperliquid_cancel_strategy.",
    };
  }

  /**
   * Starts an idea from its card in the chat (hyperliquid_find_ideas), on
   * paper or live: the user's tap is the approval. The idea is read from
   * the saved reply, never from the request, and the strategy runs for the
   * agent that found it, in that chat. Tapping twice starts it once.
   */
  /** An idea on a card in the user's chat, and the agent and chat it belongs to (read from the saved reply). */
  private async cardIdea(userId: string, pick: IdeaPick) {
    const message = await this.prisma.message.findUnique({
      where: { id: pick.messageId },
      select: {
        parts: true,
        metadata: true,
        conversation: {
          select: {
            id: true,
            userId: true,
            agentId: true,
            organisationId: true,
          },
        },
      },
    });
    if (!message || message.conversation.userId !== userId)
      throw new NotFoundException('Idea not found');
    const part = (message.parts as IdeasPart[]).find(
      (p) =>
        IDEA_TOOLS.includes(p.type ?? '') &&
        p.toolCallId === pick.toolCallId &&
        p.state === 'output-available',
    );
    const idea = part?.output?.ideas?.find((i) => i.id === pick.ideaId);
    if (!idea) throw new NotFoundException('Idea not found');
    const { conversation } = message;
    const metadata = message.metadata as { agentId?: string } | null;
    const target: Target = {
      organisationId: conversation.organisationId,
      userId,
      agentId: metadata?.agentId ?? conversation.agentId,
      conversationId: conversation.id,
    };
    return { idea, target };
  }

  async startIdea(userId: string, pick: IdeaPick & { paper: boolean }) {
    const { idea, target } = await this.cardIdea(userId, pick);
    const started = await this.prisma.perpsStrategy.findFirst({
      where: {
        userId,
        conversationId: target.conversationId,
        market: idea.market,
        side: idea.side,
        trigger: idea.trigger,
        triggerPrice: idea.triggerPrice,
        paper: pick.paper,
        status: { in: [...LIVE, 'firing'] },
      },
    });
    if (started) return { already: true, strategy: view(started) };
    const review = await this.review(
      userId,
      target.agentId,
      {
        market: idea.market,
        side: idea.side,
        trigger: idea.trigger,
        triggerPrice: idea.triggerPrice,
        sizeUsd: idea.sizeUsd,
        leverage: idea.leverage,
        stopLoss: idea.stopLoss,
        takeProfit: idea.takeProfit,
        expiresInHours: idea.expiresInHours,
        paper: pick.paper,
      },
      true,
    );
    const { strategyId } = await this.start(target, review.input, true);
    const row = await this.prisma.perpsStrategy.findUniqueOrThrow({
      where: { id: strategyId },
    });
    return { already: false, strategy: view(row) };
  }

  /**
   * What starting an idea live needs, for its card to walk the user
   * through: a wallet, enough free margin on Hyperliquid, and if not, the
   * deposit from the wallet that covers it (with its fees), or, when the
   * wallet hasn't the USDC either, where to send it (Base) and how much.
   */
  async livePlan(userId: string, pick: IdeaPick) {
    const { idea, target } = await this.cardIdea(userId, pick);
    const address = await this.hyperliquid.address(userId).catch(() => null);
    if (!address) return { wallet: false as const };
    const account = await this.hyperliquid.account(userId, true);
    // The margin it holds at its leverage, with room for fees and the move to the trigger.
    const marginUsd =
      Math.ceil(
        (Number(idea.sizeUsd) / Math.max(idea.leverage, 1)) * MARGIN_ROOM * 100,
      ) / 100;
    const freeUsd = Math.floor(account.withdrawable * 100) / 100;
    if (freeUsd >= marginUsd)
      return { wallet: true as const, ready: true, marginUsd, freeUsd };
    const amount = String(
      Math.max(MIN_TOP_UP_USD, Math.ceil(marginUsd - freeUsd + FEE_ROOM_USD)),
    );
    const base = { wallet: true as const, ready: false, marginUsd, freeUsd };
    try {
      const review = await this.hyperliquid.reviewDeposit(
        userId,
        target.agentId,
        amount,
      );
      const c = review.input.checkout as {
        from: { name: string };
        arrives: string;
        fees: string;
        receive: { amount: string };
      };
      return {
        ...base,
        deposit: {
          amount,
          from: c.from.name,
          arrives: c.arrives,
          fees: c.fees,
          receive: c.receive.amount,
        },
      };
    } catch (error) {
      if (!(error instanceof ToolInputError)) throw error;
      // Not enough USDC in the wallet on any network: where to send it.
      const network = walletNetworkNamed('base')!;
      return {
        ...base,
        receive: {
          address,
          amount,
          token: { symbol: 'USDC', address: network.usdc },
          chain: {
            key: network.key,
            name: network.name,
            family: 'evm',
            mainnet: true,
          },
        },
        reason: error.message,
      };
    }
  }

  /** Moves the USDC an idea's live start is short of from the wallet to Hyperliquid (the user's tap on its card approves it). */
  async fundIdea(userId: string, pick: IdeaPick) {
    const plan = await this.livePlan(userId, pick);
    if (!plan.wallet) throw new ToolInputError(NO_WALLET);
    if (plan.ready) return { already: true };
    if (!('deposit' in plan) || !plan.deposit)
      throw new ToolInputError(
        "The wallet doesn't hold enough USDC on any network yet: send it to the wallet first.",
      );
    const { target } = await this.cardIdea(userId, pick);
    const review = await this.hyperliquid.reviewDeposit(
      userId,
      target.agentId,
      plan.deposit.amount,
    );
    return this.hyperliquid.deposit(userId, target.agentId, review.input);
  }

  /** The user's strategies (an agent's only, if given), newest first: live ones and the last finished. */
  async list(userId: string, agentId?: string) {
    const rows = await this.prisma.perpsStrategy.findMany({
      where: { userId, venue: VENUE, ...(agentId && { agentId }) },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map(view);
  }

  /** Cancels a strategy: one waiting stops; a paper position closes at the price now; a live one stops trailing (the position and its stop stay). */
  async cancel(userId: string, id: string, agentId?: string) {
    const row = await this.prisma.perpsStrategy.findFirst({
      where: { id, userId, ...(agentId && { agentId }) },
    });
    if (!row) throw new NotFoundException('Strategy not found');
    if (!LIVE.includes(row.status))
      return {
        cancelled: false,
        status: row.status,
        note: 'It had already ended.',
      };
    if (row.status === 'open' && row.paper) {
      const mids = await this.hyperliquid.mids(dexOf(row.market));
      const price = mids.get(row.market);
      if (price) {
        await this.closePaper(row, price, 'cancelled');
        return { cancelled: true, status: 'done' };
      }
    }
    const status = row.status === 'open' ? 'done' : 'cancelled';
    const note =
      row.status === 'open'
        ? 'Stopped trailing: the position and its stop loss stay on Hyperliquid.'
        : 'Cancelled before it fired.';
    const { count } = await this.prisma.perpsStrategy.updateMany({
      where: { id, status: row.status },
      data: { status, note, closedAt: new Date() },
    });
    return { cancelled: count === 1, status, note };
  }

  /** Checks the user's live strategies against the price: the next check's time (ISO), or null when none are left. */
  async check(userId: string): Promise<string | null> {
    const rows = await this.prisma.perpsStrategy.findMany({
      where: { userId, venue: VENUE, status: { in: LIVE } },
      orderBy: { createdAt: 'asc' },
    });
    if (!rows.length) return null;
    const prices = new Map<string, number>();
    try {
      for (const dex of new Set(rows.map((r) => dexOf(r.market))))
        for (const [m, p] of await this.hyperliquid.mids(dex)) prices.set(m, p);
    } catch (error) {
      this.logger.warn(`Strategies not checked: ${String(error)}`);
      return nextTick(Date.now() + STRATEGY_RETRY_MS - STRATEGY_TICK_MS);
    }
    let left = 0;
    for (const row of rows) {
      try {
        if (await this.checkOne(row, prices.get(row.market))) left++;
      } catch (error) {
        this.logger.error(`Strategy ${row.id}: ${String(error)}`);
        left++;
      }
    }
    return left ? nextTick() : null;
  }

  /** One strategy: still live afterwards? */
  private async checkOne(row: PerpsStrategy, price: number | undefined) {
    if (
      row.status === 'active' &&
      row.expiresAt &&
      row.expiresAt < new Date()
    ) {
      if (await this.update(row, { status: 'expired', closedAt: new Date() }))
        await this.announce(
          row,
          `⏱️ My strategy to ${row.side} ${row.market} ${row.trigger} ${priceWords(Number(row.triggerPrice))} expired without firing.`,
        );
      return false;
    }
    if (!price) return true;
    const isLong = row.side === 'long';
    if (row.status === 'active') {
      if (
        !triggered(
          {
            trigger: row.trigger as 'above' | 'below',
            triggerPrice: Number(row.triggerPrice),
          },
          price,
        )
      )
        return true;
      return row.paper ? this.firePaper(row, price) : this.fireLive(row, price);
    }
    // Open: a paper position, or a live one with a trailing stop.
    const stop = num(row.currentStop);
    if (row.trailPercent && stop !== undefined) {
      const next = trail(
        { isLong, trailPercent: row.trailPercent },
        { peak: num(row.peakPrice) ?? price, stop },
        price,
      );
      if (row.paper) {
        const exit = paperExit(
          { isLong, takeProfit: num(row.takeProfit) },
          stop,
          price,
        );
        if (exit) return this.closePaper(row, exit.price, exit.why);
        await this.update(row, {
          peakPrice: String(next.peak),
          currentStop: String(next.stop),
        });
        return true;
      }
      return this.trailLive(row, next);
    }
    if (row.paper) {
      const exit = paperExit(
        { isLong, takeProfit: num(row.takeProfit) },
        stop,
        price,
      );
      if (exit) return this.closePaper(row, exit.price, exit.why);
      return true;
    }
    // Live without a trailing stop: nothing to manage (PerpsWatcher reports it).
    await this.update(row, { status: 'done', closedAt: new Date() });
    return false;
  }

  /** Fires a live strategy: opened at market within the rules (checked again now), watched, announced. Paused: it waits. */
  private async fireLive(row: PerpsStrategy, price: number) {
    const rules = await this.rules.get(row.userId, row.agentId, VENUE);
    // Paused by the user: it keeps waiting, and fires once they resume (if the price is still there).
    if (rules?.paused) return true;
    if (!(await this.update(row, { status: 'firing', firedAt: new Date() })))
      return false;
    const isLong = row.side === 'long';
    const stop = firstStop(
      {
        isLong,
        stopLoss: num(row.stopLoss),
        trailPercent: row.trailPercent ?? undefined,
      },
      price,
    );
    const moved = `${row.market} ${row.trigger === 'above' ? 'rose to' : 'fell to'} ${priceWords(price)}`;
    try {
      if (!rules && !row.byUser)
        throw new ToolInputError(
          'the trading rules were removed, so it can’t open positions.',
        );
      const order = {
        ...(row.byUser && { marginMode: USER_MARGIN }),
        market: row.market,
        side: row.side as 'long' | 'short',
        sizeUsd: row.sizeUsd,
        leverage: row.leverage,
        ...(row.takeProfit && { takeProfit: row.takeProfit }),
        ...(stop !== undefined && { stopLoss: priceOf(stop) }),
      };
      // Priced now, not from a cache that may be seconds behind the move.
      this.hyperliquid.forgetMarkets(dexOf(row.market));
      const review = await this.hyperliquid.reviewOpen(
        row.userId,
        row.byUser ? null : row.agentId,
        order,
      );
      const opened = await this.watcher.open(row, review.input, row.byUser);
      if (!('filledPrice' in opened) || opened.filledPrice === undefined)
        throw new ToolInputError('it didn’t fill.');
      const entry = opened.filledPrice;
      await this.prisma.perpsStrategy.update({
        where: { id: row.id },
        data: {
          status: row.trailPercent ? 'open' : 'done',
          entryPrice: String(entry),
          size: String(opened.filledSize),
          ...(stop !== undefined && { currentStop: priceOf(stop) }),
          peakPrice: String(entry),
          ...(!row.trailPercent && { closedAt: new Date() }),
        },
      });
      await this.announce(
        row,
        `⚡ ${moved}, so my strategy fired: I opened a ${row.side} of ${opened.position.replace(/^\w+ /, '')} at ${priceWords(entry)}, ${row.leverage}x${stop !== undefined ? `, stop ${priceWords(Number(priceOf(stop)))}` : ''}${row.takeProfit ? `, take profit ${priceWords(Number(row.takeProfit))}` : ''}${row.trailPercent ? ` (trailing ${row.trailPercent}%)` : ''}. ${tradeLink(row.market)}`,
      );
      return !!row.trailPercent;
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await this.prisma.perpsStrategy.update({
        where: { id: row.id },
        data: { status: 'failed', note: reason, closedAt: new Date() },
      });
      await this.announce(
        row,
        `⚠️ ${moved} and my strategy fired, but nothing was opened: ${reason}`,
      );
      return false;
    }
  }

  /** Moves a live position's stop with the price (never back); done once the position is gone. */
  private async trailLive(
    row: PerpsStrategy,
    next: { peak: number; stop: number; moved: boolean },
  ) {
    const account = await this.hyperliquid.account(row.userId, true);
    const held = account.positions.find((p) => p.market === row.market);
    if (!held || held.isLong !== (row.side === 'long')) {
      // Closed (its stop, take profit, or by hand): PerpsWatcher reports the result.
      await this.update(row, { status: 'done', closedAt: new Date() });
      return false;
    }
    if (next.moved) {
      const stop = priceOf(next.stop);
      await this.hyperliquid.setTpsl(row.userId, row.agentId, {
        market: row.market,
        stopLoss: stop,
      });
      await this.update(row, {
        peakPrice: String(next.peak),
        currentStop: stop,
      });
    } else if (next.peak !== num(row.peakPrice))
      await this.update(row, { peakPrice: String(next.peak) });
    return true;
  }

  /** Fires a paper strategy: filled on paper at the mid price. */
  private async firePaper(row: PerpsStrategy, price: number) {
    const isLong = row.side === 'long';
    const size = Number(row.sizeUsd) / price;
    const stop = firstStop(
      {
        isLong,
        stopLoss: num(row.stopLoss),
        trailPercent: row.trailPercent ?? undefined,
      },
      price,
    );
    if (
      !(await this.update(row, {
        status: 'open',
        firedAt: new Date(),
        entryPrice: String(price),
        size: String(size),
        peakPrice: String(price),
        ...(stop !== undefined && { currentStop: String(stop) }),
      }))
    )
      return false;
    await this.announce(
      row,
      `📝 Paper: ${row.market} ${row.trigger === 'above' ? 'rose to' : 'fell to'} ${priceWords(price)}, so my paper strategy opened a ${row.side} worth ${usd(Number(row.sizeUsd))} at ${priceWords(price)}, ${row.leverage}x${stop !== undefined ? `, stop ${priceWords(stop)}` : ''}${row.takeProfit ? `, take profit ${priceWords(Number(row.takeProfit))}` : ''}${row.trailPercent ? ` (trailing ${row.trailPercent}%)` : ''}. Nothing was placed.`,
    );
    return true;
  }

  /** Closes a paper position at a price, with its result before fees. */
  private async closePaper(
    row: PerpsStrategy,
    price: number,
    why: 'take profit' | 'stop loss' | 'cancelled',
  ) {
    const result = pnl(
      row.side === 'long',
      Number(row.size),
      Number(row.entryPrice),
      price,
    );
    if (
      !(await this.update(row, {
        status: 'done',
        exitPrice: String(price),
        pnlUsd: result.toFixed(2),
        note: why,
        closedAt: new Date(),
      }))
    )
      return false;
    await this.announce(
      row,
      `📝 Paper: my ${row.side} on ${row.market} closed at ${priceWords(price)} (${why}). Result: ${result >= 0 ? '+' : ''}${usd(result)} before fees, from ${priceWords(Number(row.entryPrice))}.`,
    );
    return false;
  }

  private announce(row: Target, text: string) {
    return this.orders
      .announce(row, text, { perpsStrategyId: (row as PerpsStrategy).id })
      .catch((error: unknown) =>
        this.logger.error(`Strategy notice not sent: ${String(error)}`),
      );
  }

  /** Updates a row still in the state it was read in (so two checks don't both act on it). */
  private async update(
    row: PerpsStrategy,
    data: Partial<
      Pick<
        PerpsStrategy,
        | 'status'
        | 'firedAt'
        | 'closedAt'
        | 'entryPrice'
        | 'size'
        | 'peakPrice'
        | 'currentStop'
        | 'exitPrice'
        | 'pnlUsd'
        | 'note'
      >
    >,
  ) {
    const { count } = await this.prisma.perpsStrategy.updateMany({
      where: { id: row.id, status: row.status },
      data,
    });
    return count === 1;
  }
}

/** A strategy as the app and the agent see it. */
function view(row: PerpsStrategy) {
  return {
    id: row.id,
    agentId: row.agentId,
    market: row.market,
    side: row.side as 'long' | 'short',
    trigger: row.trigger as 'above' | 'below',
    triggerPrice: Number(row.triggerPrice),
    sizeUsd: Number(row.sizeUsd),
    leverage: row.leverage,
    takeProfit: num(row.takeProfit) ?? null,
    stopLoss: num(row.stopLoss) ?? null,
    trailPercent: row.trailPercent,
    paper: row.paper,
    status: row.status,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    firedAt: row.firedAt?.toISOString() ?? null,
    entryPrice: num(row.entryPrice) ?? null,
    currentStop: num(row.currentStop) ?? null,
    exitPrice: num(row.exitPrice) ?? null,
    pnlUsd: num(row.pnlUsd) ?? null,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The Inngest function (served at /api/inngest): sleeps until due, checks, plans the next. */
@Injectable()
export class PerpsStrategiesFunction {
  readonly fn;

  constructor(strategies: PerpsStrategies, queue: PerpsStrategyQueue) {
    this.fn = inngest.createFunction(
      {
        id: 'perps-strategies',
        name: 'Perps strategies check',
        triggers: [{ event: PERPS_STRATEGIES }],
        // One chain per user: planning twice makes one run.
        concurrency: { key: 'event.data.userId', limit: 1 },
        retries: 1,
      },
      async ({ event, step }) => {
        const due = event.data as StrategyCheck;
        await step.sleepUntil('wait-until-due', due.at);
        const next = await step.run('check', () =>
          strategies.check(due.userId),
        );
        if (next)
          await step.run('plan-next', () =>
            queue.plan({ userId: due.userId, at: next }),
          );
        return { next };
      },
    );
  }
}
