import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { ChatRealtime, snapshotOf } from '../conversations/chat-realtime.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { Notifiers } from '../conversations/notifiers.js';
import type { Prisma, TradeOrder } from '../generated/prisma/client.js';
import {
  MessageRole,
  MessageStatus,
  TradeOrderStatus,
} from '../generated/prisma/enums.js';
import { walletNetworkNamed } from '../integrations/wallet/wallet-network.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import { TradeOrderQueue } from './trade-order-queue.js';
import {
  amountOf,
  noticeText,
  priceOf,
  type NoticeOutcome,
} from './trade-order-notice.js';
import { TradeProviders, type TradeOrderState } from './trade-providers.js';

/** An order just placed, to track (what TradeOrder stores). */
export type NewTradeOrder = Pick<
  TradeOrder,
  | 'organisationId'
  | 'userId'
  | 'agentId'
  | 'conversationId'
  | 'provider'
  | 'chain'
  | 'externalId'
  | 'kind'
  | 'sellToken'
  | 'sellSymbol'
  | 'sellDecimals'
  | 'sellAmount'
  | 'buyToken'
  | 'buySymbol'
  | 'buyDecimals'
  | 'buyAmount'
  | 'link'
  | 'expiresAt'
>;

/** How often an open order is checked: often at first (market orders fill in minutes), then less. */
export const FIRST_CHECK_MS = 2 * 60_000;
export const SOON_CHECK_MS = 2 * 60_000;
export const LATER_CHECK_MS = 10 * 60_000;
/** For how long after it's placed it counts as new. */
export const NEW_ORDER_MS = 30 * 60_000;
/** A last check this long after it expires, when the exchange has marked it. */
export const AFTER_EXPIRY_MS = 2 * 60_000;
/** When the exchange can't be reached, the next try. */
export const RETRY_MS = 10 * 60_000;

const AGENT = { select: { id: true, name: true, avatar: true, role: true } };
type WithAgent = TradeOrder & {
  agent: {
    id: string;
    name: string;
    avatar: string | null;
    role: string;
  } | null;
};

const STATUS: Record<TradeOrderState['status'], TradeOrderStatus> = {
  open: TradeOrderStatus.OPEN,
  filled: TradeOrderStatus.FILLED,
  cancelled: TradeOrderStatus.CANCELLED,
  expired: TradeOrderStatus.EXPIRED,
};

/**
 * Orders agents placed for the user that fill later (CoW Protocol market
 * and limit orders): recorded once placed, checked on their exchange until
 * they close (trade-order-check), listed and cancelled from the app. When
 * one fills, expires or is cancelled outside makbots, the agent that placed
 * it says so in its chat and on the user's paired apps: written by code
 * from the exchange's answer, with no model call.
 */
@Injectable()
export class TradeOrdersService {
  private readonly logger = new Logger(TradeOrdersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly providers: TradeProviders,
    private readonly queue: TradeOrderQueue,
    private readonly conversations: ConversationsService,
    private readonly realtime: ChatRealtime,
    private readonly notifiers: Notifiers,
  ) {}

  /** Tracks an order just placed (once, however often it's recorded) and plans its first check. */
  async record(order: NewTradeOrder): Promise<TradeOrder> {
    const row = await this.prisma.tradeOrder.upsert({
      where: {
        provider_chain_externalId: {
          provider: order.provider,
          chain: order.chain,
          externalId: order.externalId,
        },
      },
      create: order,
      update: {},
    });
    // The order is placed either way: a check that can't be planned is
    // logged, never reported as the order failing.
    if (row.status === TradeOrderStatus.OPEN)
      await this.queue
        .plan({
          orderId: row.id,
          at: new Date(Date.now() + FIRST_CHECK_MS).toISOString(),
        })
        .catch((error: unknown) =>
          this.logger.error(
            `Couldn't plan the first check of order ${row.id}: ${String(error)}`,
          ),
        );
    return row;
  }

  /** The user's orders in the organisation, newest first: open ones and their history. */
  async list(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const rows = await this.prisma.tradeOrder.findMany({
      where: { userId: user.id, organisationId },
      include: { agent: AGENT },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((row) => this.view(row));
  }

  /**
   * Cancels one of the user's open orders from their wallet. If the
   * exchange says it already closed, it's brought up to date instead and
   * the reason given.
   */
  async cancel(user: PublicUser, organisationId: string, id: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const order = await this.prisma.tradeOrder.findFirst({
      where: { id, userId: user.id, organisationId },
    });
    if (!order) throw new NotFoundException('That order is not yours.');
    if (order.status !== TradeOrderStatus.OPEN)
      throw new ConflictException(
        `That order is already ${order.status.toLowerCase()}.`,
      );
    const provider = this.providers.get(order.provider);
    if (!provider)
      throw new BadRequestException("That order's exchange isn't available.");
    try {
      await provider.cancel(order);
    } catch (error) {
      // Closed on the exchange meanwhile (filled, say): catch up, and say so.
      await this.check(order.id).catch(() => undefined);
      throw new BadRequestException(
        error instanceof Error ? error.message : "Couldn't cancel that order.",
      );
    }
    await this.closed(order, { status: 'cancelled' });
    return this.view(
      await this.prisma.tradeOrder.findUniqueOrThrow({
        where: { id },
        include: { agent: AGENT },
      }),
    );
  }

  /** An order cancelled through makbots (an agent, on the user's word): closed, with no notice. */
  async cancelledHere(provider: string, chain: string, externalId: string) {
    const order = await this.prisma.tradeOrder.findUnique({
      where: { provider_chain_externalId: { provider, chain, externalId } },
    });
    if (order) await this.closed(order, { status: 'cancelled' });
  }

  /**
   * Checks the order on its exchange. Still open: when to check it next
   * (ISO). Closed: the record updated and the agent's notice posted, once
   * however often this runs; null, nothing more to check.
   */
  async check(orderId: string): Promise<string | null> {
    const order = await this.prisma.tradeOrder.findUnique({
      where: { id: orderId },
    });
    if (!order || order.status !== TradeOrderStatus.OPEN) return null;
    const provider = this.providers.get(order.provider);
    if (!provider) return null;
    let state: TradeOrderState;
    try {
      state = await provider.state(order);
    } catch (error) {
      this.logger.warn(
        `Couldn't check order ${order.id} on ${order.provider}: ${String(error)}`,
      );
      return new Date(Date.now() + RETRY_MS).toISOString();
    }
    if (state.status === 'open') return nextCheck(order).toISOString();
    if (await this.closed(order, state)) await this.notify(order, state);
    return null;
  }

  /** Marks it closed if it's still open here: true if this call did (so its notice goes once). */
  private async closed(
    order: TradeOrder,
    state: Exclude<TradeOrderState, { status: 'open' }>,
  ) {
    const { count } = await this.prisma.tradeOrder.updateMany({
      where: { id: order.id, status: TradeOrderStatus.OPEN },
      data: {
        status: STATUS[state.status],
        closedAt: new Date(),
        ...(state.status === 'filled' && {
          soldAmount: state.sold,
          boughtAmount: state.bought,
        }),
      },
    });
    return count === 1;
  }

  /** The agent's notice: in the order's chat (pushed live), and on each app the user is paired with. */
  private async notify(order: TradeOrder, outcome: NoticeOutcome) {
    const text = noticeText(
      {
        ...order,
        chainName: chainName(order.chain),
        providerName:
          this.providers.get(order.provider)?.name ?? order.provider,
      },
      outcome,
    );
    await this.announce(order, text, { tradeOrderId: order.id });
  }

  /**
   * A notice from the agent that acted, written by code (an order filled, a
   * position closed): in the chat it acted from (pushed live), and on each
   * app the user is paired with (Telegram, Slack).
   */
  async announce(
    target: Pick<
      TradeOrder,
      'organisationId' | 'userId' | 'agentId' | 'conversationId'
    >,
    text: string,
    metadata: Record<string, string>,
  ) {
    if (target.conversationId) await this.post(target, text, metadata);
    for (const app of await this.notifiers.ready(
      target.userId,
      target.organisationId,
    ))
      await this.notifiers.send(
        app.key,
        target.userId,
        target.organisationId,
        text,
      );
  }

  private async post(
    order: Pick<TradeOrder, 'agentId' | 'conversationId'>,
    text: string,
    metadata: Record<string, string>,
  ) {
    const conversationId = order.conversationId!;
    const message = await this.prisma.$transaction(async (tx) => {
      const conversation = await tx.conversation.findUnique({
        where: { id: conversationId },
        select: { agentId: true },
      });
      if (!conversation) return null;
      const row = await tx.message.create({
        data: {
          conversationId,
          role: MessageRole.ASSISTANT,
          parts: [{ type: 'text', text }] as Prisma.InputJsonValue,
          status: MessageStatus.DONE,
          metadata: {
            ...metadata,
            // A teammate placed it (in a team chat, say): it's theirs to say.
            ...(order.agentId &&
              order.agentId !== conversation.agentId && {
                agentId: order.agentId,
              }),
          },
          tokenEstimate: Math.ceil(text.length / 4),
        },
        select: { id: true },
      });
      await tx.conversation.update({
        where: { id: conversationId },
        data: { lastMessageAt: new Date() },
      });
      return row;
    });
    if (!message) return;
    const saved = await this.conversations.message(message.id);
    if (saved)
      await this.realtime
        .publish(conversationId, snapshotOf(saved))
        .catch((error: unknown) =>
          this.logger.warn(`Order notice not pushed: ${String(error)}`),
        );
  }

  /** An order as the app shows it: amounts in words, the price, and who placed it. */
  private view(row: WithAgent) {
    const sell = { symbol: row.sellSymbol, decimals: row.sellDecimals };
    const buy = { symbol: row.buySymbol, decimals: row.buyDecimals };
    const words = amountOf;
    const filled = row.soldAmount && row.boughtAmount;
    return {
      id: row.id,
      provider: row.provider,
      providerName: this.providers.get(row.provider)?.name ?? row.provider,
      chain: row.chain,
      chainName: chainName(row.chain),
      kind: row.kind,
      status: row.status.toLowerCase(),
      sellSymbol: row.sellSymbol,
      buySymbol: row.buySymbol,
      sell: words(row.sellAmount, sell),
      atLeast: words(row.buyAmount, buy),
      limitPrice: priceOf(
        BigInt(row.sellAmount),
        sell,
        BigInt(row.buyAmount),
        buy,
      ),
      ...(filled && {
        sold: words(row.soldAmount!, sell),
        bought: words(row.boughtAmount!, buy),
        filledPrice: priceOf(
          BigInt(row.soldAmount!),
          sell,
          BigInt(row.boughtAmount!),
          buy,
        ),
      }),
      link: row.link,
      expiresAt: row.expiresAt.toISOString(),
      closedAt: row.closedAt?.toISOString() ?? null,
      createdAt: row.createdAt.toISOString(),
      conversationId: row.conversationId,
      agent: row.agent,
    };
  }
}

/** When to check an open order next: soon while it's new, then less often, and just after it expires. */
export function nextCheck(
  order: Pick<TradeOrder, 'createdAt' | 'expiresAt'>,
  now = Date.now(),
): Date {
  const age = now - order.createdAt.getTime();
  const every = age < NEW_ORDER_MS ? SOON_CHECK_MS : LATER_CHECK_MS;
  const afterExpiry = order.expiresAt.getTime() + AFTER_EXPIRY_MS;
  // Past its expiry and the exchange still says open: keep checking, at the slow pace.
  if (now >= afterExpiry) return new Date(now + LATER_CHECK_MS);
  return new Date(Math.min(now + every, afterExpiry));
}

const chainName = (key: string) => walletNetworkNamed(key)?.name ?? key;
