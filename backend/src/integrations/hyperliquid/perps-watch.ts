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
        await this.update(row, { status: 'closed', closedAt: new Date() });
      return entry;
    }
    if (!position || (position.isLong ? 'long' : 'short') !== row.side) {
      if (!(await this.update(row, { status: 'closed', closedAt: new Date() })))
        return false;
      await this.orders.announce(row, await this.closedText(row), {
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

  /** What happened to a closed position, from its fills: how it closed and the result. */
  private async closedText(row: PerpsPosition) {
    const fills = await this.hyperliquid
      .fillsSince(row.userId, row.market, row.openedAt)
      .catch(() => []);
    const closing = fills.filter((f) => f.closedPnl !== 0 || f.liquidation);
    const pnl = closing.reduce((t, f) => t + f.closedPnl - f.fee, 0);
    const last = closing.at(-1);
    const how = closing.some((f) => f.liquidation)
      ? 'was liquidated'
      : last
        ? `closed at ${priceWords(last.price)}`
        : 'closed';
    return `My ${row.side} on ${row.market} ${how}.${closing.length ? ` Result: ${pnl >= 0 ? '+' : ''}${usd(pnl)}, fees included.` : ''}`;
  }

  /** Updates a row still in the state it was read in (so two checks don't both report it). */
  private async update(
    row: PerpsPosition,
    data: Partial<Pick<PerpsPosition, 'status' | 'closedAt' | 'warnedAt'>>,
  ) {
    const { count } = await this.prisma.perpsPosition.updateMany({
      where: { id: row.id, status: row.status },
      data,
    });
    return count === 1;
  }
}

/** The Inngest function (served at /api/inngest): sleeps until due, checks, plans the next. */
@Injectable()
export class PerpsWatchFunction {
  readonly fn;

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
  }
}
