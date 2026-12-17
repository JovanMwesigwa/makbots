import { Injectable, Logger } from '@nestjs/common';
import type { PerpsPosition } from '../../generated/prisma/client.js';
import { inngest } from '../../inngest/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import { priceWords, usd } from './hyperliquid-markets.js';
import {
  Hyperliquid,
  VENUE,
  type OpenPositionApproval,
  type PerpAccount,
  type PerpFill,
} from './hyperliquid.service.js';

export const PERPS_WATCH = 'perps/watch';

export interface PerpsWatchCheck {
  userId: string;
  /** When to check (ISO). */
  at: string;
}

/** How often positions are checked, and again after Hyperliquid couldn't be reached. */
export const WATCH_MS = 2 * 60_000;
export const WATCH_RETRY_MS = 10 * 60_000;
/** Warned when the price is this close to liquidation (a fraction of the price)… */
export const LIQUIDATION_WARNING = 0.05;
/** …at most this often per position. */
export const WARN_EVERY_MS = 60 * 60_000;

/**
 * The next check's time: on a WATCH_MS grid, so checks planned from two
 * places (a second position opened) land on the same time and are sent
 * once (the event id dedupes them), one chain per user.
 */
export const nextCheck = (now = Date.now(), every = WATCH_MS) =>
  new Date((Math.floor(now / every) + 1) * every).toISOString();

/**
 * Hands position checks to Inngest (`perps-watch`): each check plans the
 * next while the user has positions agents opened. Tests replace it.
 */
@Injectable()
export class PerpsWatchQueue {
  async plan(check: PerpsWatchCheck): Promise<void> {
    await inngest.send({
      id: `perps-watch-${check.userId}-${check.at}`,
      name: PERPS_WATCH,
      data: check,
    });
  }
}

/** How a position closed: by its take profit or stop loss, liquidated, or closed (by hand, an agent, or on Hyperliquid). */
export type ClosedBy = 'take_profit' | 'stop_loss' | 'liquidated' | 'closed';

/** How a position turned out, from its fills and funding. Nulls where Hyperliquid had nothing to go on. */
export interface ClosedResult {
  closedBy: ClosedBy;
  entryPrice: number | null;
  exitPrice: number | null;
  /** The size closed. */
  size: number | null;
  /** Realised P&L, less every fee (opening and closing), plus funding (received positive). */
  pnlUsd: number | null;
  feesUsd: number | null;
  fundingUsd: number | null;
}

const round = (n: number, decimals = 6) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;

/** The fills that reduced or closed the position (a liquidation included). */
const closingFills = (fills: PerpFill[]) =>
  fills.filter((f) => !f.opening || f.liquidation);

/**
 * A closed position's result from its fills since it opened, the funding
 * on its market since then, and the kind of order that closed it
 * ("Take Profit Market", "Stop Market"…, from Hyperliquid).
 */
export function closedResult(
  fills: PerpFill[],
  fundingUsd: number | null,
  closingKind: string | null,
): ClosedResult {
  const opening = fills.filter((f) => f.opening && !f.liquidation);
  const closing = closingFills(fills);
  const avg = (list: PerpFill[]) => {
    const size = list.reduce((t, f) => t + f.size, 0);
    return size ? list.reduce((t, f) => t + f.price * f.size, 0) / size : null;
  };
  const closedBy: ClosedBy = closing.some((f) => f.liquidation)
    ? 'liquidated'
    : /take profit/i.test(closingKind ?? '')
      ? 'take_profit'
      : /stop/i.test(closingKind ?? '')
        ? 'stop_loss'
        : 'closed';
  const entryPrice = avg(opening);
  if (!closing.length)
    return {
      closedBy,
      entryPrice,
      exitPrice: null,
      size: null,
      pnlUsd: null,
      feesUsd: null,
      fundingUsd,
    };
  const fees = fills.reduce((t, f) => t + f.fee, 0);
  const realised = closing.reduce((t, f) => t + f.closedPnl, 0);
  return {
    closedBy,
    entryPrice,
    exitPrice: avg(closing),
    size: closing.reduce((t, f) => t + f.size, 0),
    pnlUsd: realised - fees + (fundingUsd ?? 0),
    feesUsd: fees,
    fundingUsd,
  };
}

const HOW: Record<ClosedBy, string> = {
  take_profit: 'hit its take profit',
  stop_loss: 'hit its stop loss',
  liquidated: 'was liquidated',
  closed: 'closed',
};

/** The agent's words for a closed position: how, at what price, and the result after fees and funding. */
export function closedWords(
  row: Pick<PerpsPosition, 'side' | 'market'>,
  r: ClosedResult,
): string {
  const at = r.exitPrice === null ? '' : ` at ${priceWords(r.exitPrice)}`;
  const entry =
    r.entryPrice === null ? '' : ` (entry ${priceWords(r.entryPrice)})`;
  const head = `My ${row.side} on ${row.market} ${HOW[r.closedBy]}${at}${entry}.`;
  if (r.pnlUsd === null) return head;
  const signed = (n: number) => `${n >= 0 ? '+' : ''}${usd(n)}`;
  const costs = [
    `fees ${usd(r.feesUsd ?? 0)}`,
    ...(r.fundingUsd ? [`funding ${signed(r.fundingUsd)}`] : []),
  ].join(', ');
  return `${head} Result: ${signed(r.pnlUsd)} (${costs}).`;
}

/** A result as the row's columns (numbers as strings, like the other positions). */
const resultColumns = (r: ClosedResult) => {
  const str = (n: number | null) => (n === null ? null : String(round(n)));
  return {
    closedBy: r.closedBy,
    entryPrice: str(r.entryPrice),
    exitPrice: str(r.exitPrice),
    size: str(r.size),
    pnlUsd: str(r.pnlUsd),
    feesUsd: str(r.feesUsd),
    fundingUsd: str(r.fundingUsd),
  };
};

/** A closed position for the app's Closed list. */
export interface ClosedPerp {
  id: string;
  agentId: string | null;
  market: string;
  side: string;
  /** Null on positions closed before results were kept. */
  closedBy: ClosedBy | null;
  entryPrice: number | null;
  exitPrice: number | null;
  size: number | null;
  pnlUsd: number | null;
  feesUsd: number | null;
  fundingUsd: number | null;
  openedAt: string;
  closedAt: string | null;
}

const num = (v: string | null) => (v === null ? null : Number(v));

/**
 * Watches the positions agents opened: when one closes (take profit, stop
 * loss, closed elsewhere, liquidated) or nears liquidation, the agent that
 * opened it says so in its chat, in words written here, not by the model.
 */
@Injectable()
export class PerpsWatcher {
  private readonly logger = new Logger(PerpsWatcher.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly hyperliquid: Hyperliquid,
    private readonly orders: TradeOrdersService,
    private readonly queue: PerpsWatchQueue,
  ) {}

  /**
   * Opens a position for an agent (approved, on autopilot, or a strategy
   * firing) and watches it. Opened but not watched still counts as opened.
   */
  async open(
    target: Pick<
      PerpsPosition,
      'organisationId' | 'userId' | 'conversationId'
    > & { agentId: string },
    approved: OpenPositionApproval,
    /** The user started it themselves: the agent's rules don't apply. */
    byUser = false,
  ) {
    const opened = await this.hyperliquid.open(
      target.userId,
      byUser ? null : target.agentId,
      approved,
    );
    const watched = await this.track({
      organisationId: target.organisationId,
      userId: target.userId,
      agentId: target.agentId,
      conversationId: target.conversationId,
      market: approved.market,
      side: approved.order.side,
      waiting: opened.status === 'waiting',
    }).then(
      () => true,
      (error: unknown) => {
        this.logger.error(
          `Opened ${approved.market} but couldn't watch it: ${String(error)}`,
        );
        return false;
      },
    );
    return {
      ...opened,
      ...(watched && {
        watching:
          "You'll post in this chat when it closes or nears liquidation.",
      }),
    };
  }

  /** Records a position an agent opened (or a limit entry waiting to), and makes sure it's watched. */
  async track(
    position: Pick<
      PerpsPosition,
      | 'organisationId'
      | 'userId'
      | 'agentId'
      | 'conversationId'
      | 'market'
      | 'side'
    > & { waiting: boolean },
  ) {
    const { waiting, ...rest } = position;
    const open = await this.prisma.perpsPosition.findFirst({
      where: {
        userId: rest.userId,
        venue: VENUE,
        market: rest.market,
        status: { in: ['open', 'waiting'] },
      },
    });
    // Added to: the one already watched stays.
    if (!open)
      await this.prisma.perpsPosition.create({
        data: { ...rest, venue: VENUE, status: waiting ? 'waiting' : 'open' },
      });
    await this.queue.plan({ userId: rest.userId, at: nextCheck() });
  }

  /** Checks the user's watched positions: the next check's time (ISO), or null when none are left. */
  async check(userId: string): Promise<string | null> {
    const rows = await this.prisma.perpsPosition.findMany({
      where: { userId, venue: VENUE, status: { in: ['open', 'waiting'] } },
    });
    if (!rows.length) return null;
    let account: PerpAccount;
    try {
      account = await this.hyperliquid.account(userId, true);
    } catch (error) {
      this.logger.warn(`Positions not checked: ${String(error)}`);
      return nextCheck(Date.now() + WATCH_RETRY_MS - WATCH_MS);
    }
    let left = 0;
    for (const row of rows) if (await this.checkOne(row, account)) left++;
    return left ? nextCheck() : null;
  }

  /** One position: still watched afterwards? */
  private async checkOne(row: PerpsPosition, account: PerpAccount) {
    const position = account.positions.find((p) => p.market === row.market);
    if (row.status === 'waiting') {
      if (position) {
        await this.update(row, { status: 'open' });
        return true;
      }
      const entry = account.orders.some(
        (o) => o.market === row.market && !o.reduceOnly,
      );
      // Cancelled before it filled: nothing to say.
      if (!entry)
        await this.update(row, {
          status: 'closed',
          closedAt: new Date(),
          closedBy: 'cancelled',
        });
      return entry;
    }
    if (!position || (position.isLong ? 'long' : 'short') !== row.side) {
      const result = await this.result(row);
      if (
        !(await this.update(row, {
          status: 'closed',
          closedAt: new Date(),
          ...resultColumns(result),
        }))
      )
        return false;
      await this.orders.announce(row, closedWords(row, result), {
        perpsPositionId: row.id,
      });
      return false;
    }
    const liq = position.liquidationPx;
    if (
      liq &&
      Math.abs(position.markPx - liq) / position.markPx < LIQUIDATION_WARNING &&
      (!row.warnedAt || Date.now() - row.warnedAt.getTime() > WARN_EVERY_MS)
    ) {
      await this.update(row, { warnedAt: new Date() });
      const distance = (
        (Math.abs(position.markPx - liq) / position.markPx) *
        100
      ).toFixed(1);
      await this.orders.announce(
        row,
        `⚠️ My ${row.side} on ${row.market} is ${distance}% from liquidation: the price is ${priceWords(position.markPx)}, liquidation ${priceWords(liq)} (unrealised ${usd(position.unrealizedPnl)}). Close or reduce it, or add a stop loss, to limit the loss.`,
        { perpsPositionId: row.id },
      );
    }
    return true;
  }

  /** How a closed position turned out: its fills and funding since it opened, and the order that closed it. */
  private async result(row: PerpsPosition): Promise<ClosedResult> {
    const [fills, funding] = await Promise.all([
      this.hyperliquid
        .fillsSince(row.userId, row.market, row.openedAt)
        .catch(() => []),
      this.hyperliquid
        .fundingSince(row.userId, row.market, row.openedAt)
        .catch(() => null),
    ]);
    const last = closingFills(fills).at(-1);
    const kind =
      last && !last.liquidation
        ? await this.hyperliquid
            .orderKind(row.userId, last.orderId)
            .catch(() => null)
        : null;
    return closedResult(fills, funding, kind);
  }

  /** The user's latest closed positions, with how each turned out (cancelled limit entries left out). */
  async closed(userId: string, take = 20): Promise<ClosedPerp[]> {
    const rows = await this.prisma.perpsPosition.findMany({
      where: {
        userId,
        venue: VENUE,
        status: 'closed',
        OR: [{ closedBy: null }, { closedBy: { not: 'cancelled' } }],
      },
      orderBy: { closedAt: 'desc' },
      take,
    });
    return rows.map((r) => ({
      id: r.id,
      agentId: r.agentId,
      market: r.market,
      side: r.side,
      closedBy: r.closedBy as ClosedBy | null,
      entryPrice: num(r.entryPrice),
      exitPrice: num(r.exitPrice),
      size: num(r.size),
      pnlUsd: num(r.pnlUsd),
      feesUsd: num(r.feesUsd),
      fundingUsd: num(r.fundingUsd),
      openedAt: r.openedAt.toISOString(),
      closedAt: r.closedAt?.toISOString() ?? null,
    }));
  }

  /** Everyone with a watched position, for the sweep. */
  async usersWatched(): Promise<string[]> {
    const rows = await this.prisma.perpsPosition.findMany({
      where: { venue: VENUE, status: { in: ['open', 'waiting'] } },
      distinct: ['userId'],
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  /** Updates a row still in the state it was read in (so two checks don't both report it). */
  private async update(
    row: PerpsPosition,
    data: Partial<
      Pick<
        PerpsPosition,
        | 'status'
        | 'closedAt'
        | 'warnedAt'
        | 'closedBy'
        | 'entryPrice'
        | 'exitPrice'
        | 'size'
        | 'pnlUsd'
        | 'feesUsd'
        | 'fundingUsd'
      >
    >,
  ) {
    const { count } = await this.prisma.perpsPosition.updateMany({
      where: { id: row.id, status: row.status },
      data,
    });
    return count === 1;
  }
}

/**
 * The Inngest functions (served at /api/inngest). `fn`: each user's chain,
 * which sleeps until due, checks, and plans the next. `sweep`: every 15
 * minutes, checks everyone with a watched position and restarts their
 * chain, so a chain that broke can't leave a close unreported.
 */
@Injectable()
export class PerpsWatchFunction {
  readonly fn;
  readonly sweep;

  constructor(watcher: PerpsWatcher, queue: PerpsWatchQueue) {
    this.fn = inngest.createFunction(
      {
        id: 'perps-watch',
        name: 'Perps position watch',
        triggers: [{ event: PERPS_WATCH }],
        // One chain per user: planning twice (two positions opened) makes one run.
        concurrency: { key: 'event.data.userId', limit: 1 },
        retries: 2,
      },
      async ({ event, step }) => {
        const due = event.data as PerpsWatchCheck;
        await step.sleepUntil('wait-until-due', due.at);
        const next = await step.run('check', () => watcher.check(due.userId));
        if (next)
          await step.run('plan-next', () =>
            queue.plan({ userId: due.userId, at: next }),
          );
        return { next };
      },
    );

    this.sweep = inngest.createFunction(
      {
        id: 'perps-watch-sweep',
        name: 'Perps position watch sweep',
        triggers: [{ cron: '*/15 * * * *' }],
        concurrency: { limit: 1 },
        retries: 1,
      },
      async ({ step }) => {
        const users = await step.run('users', () => watcher.usersWatched());
        for (const userId of users)
          await step.run(`check-${userId}`, async () => {
            const next = await watcher.check(userId);
            // The chain's event id is per time, so this restarts it or joins it.
            if (next) await queue.plan({ userId, at: next });
            return null;
          });
        return { users: users.length };
      },
    );
  }
}
