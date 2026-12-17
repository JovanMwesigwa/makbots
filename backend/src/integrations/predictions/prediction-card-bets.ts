import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ToolInputError } from '../integration-tools.js';
import { PredictionCompare, type Leg } from './prediction-compare.js';
import { PredictionLive } from './prediction-live.js';
import { PredictionVenues } from './prediction-venues.js';
import { Predictions } from './predictions.service.js';

/** The tools whose cards show markets to bet on (and the names before the tools were shared, for older chats). */
const CARD_TOOLS = [
  'tool-prediction_search',
  'tool-prediction_opportunities',
  'tool-prediction_market',
  'tool-polymarket_search',
  'tool-polymarket_opportunities',
  'tool-polymarket_market',
];

/** The tool whose card lines up the same bets across venues. */
const COMPARE_TOOL = 'tool-prediction_compare';

interface CardMarket {
  id?: string;
  outcomes?: { name?: string }[];
}

/** A saved odds or market call in a reply, as far as betting from its card needs it. */
interface CardPart {
  type?: string;
  toolCallId?: string;
  state?: string;
  output?: {
    venue?: string;
    events?: { venue?: string; markets?: CardMarket[] }[];
    market?: CardMarket;
    comparisons?: {
      lines?: { sides?: { quotes?: Partial<Leg>[] }[] }[];
    }[];
  };
}

type CardMessage = {
  parts: unknown;
  metadata: unknown;
  conversation: {
    id: string;
    userId: string;
    agentId: string;
    organisationId: string;
  };
};

/**
 * Bets placed from an odds card in the chat, on paper or live: the user's
 * tap is the approval. The market must be one the card showed (read from
 * the saved reply, never trusted from the request), on the venue the card
 * showed it from, and the bet is the agent's whose card it was, in that
 * chat: it settles and reports there. A live bet is still held to that
 * agent's betting rules on the venue.
 */
@Injectable()
export class PredictionCardBets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly predictions: Predictions,
    private readonly live: PredictionLive,
    private readonly compare: PredictionCompare,
    private readonly venues: PredictionVenues,
  ) {}

  /**
   * A bet from a compare card at the best price: the legs must be one
   * side of one line the card showed; each is walked through its book
   * for the amount, and the bet goes where it buys the most shares (live:
   * among the venues that take live bets).
   */
  async placeBest(
    userId: string,
    pick: {
      messageId: string;
      toolCallId: string;
      legs: Leg[];
      amountUsd: number;
      paper: boolean;
    },
  ) {
    const message = await this.messageOf(userId, pick.messageId);
    const part = (message.parts as CardPart[]).find(
      (p) =>
        p.type === COMPARE_TOOL &&
        p.toolCallId === pick.toolCallId &&
        p.state === 'output-available',
    );
    const key = (l: Partial<Leg>) =>
      `${l.venue}|${l.marketId}|${l.outcome?.toLowerCase()}`;
    const wanted = new Set(pick.legs.map(key));
    const side = (part?.output?.comparisons ?? [])
      .flatMap((c) => c.lines ?? [])
      .flatMap((l) => l.sides ?? [])
      .find((s) => {
        const shown = new Set((s.quotes ?? []).map(key));
        return [...wanted].every((k) => shown.has(k));
      });
    if (!side || !pick.legs.length)
      throw new NotFoundException('Market not found');

    const legs = pick.paper
      ? pick.legs
      : pick.legs.filter(
          (l) => this.venues.has(l.venue) && this.venues.get(l.venue).live,
        );
    if (!legs.length)
      throw new ToolInputError(
        `Live bets on ${[...new Set(pick.legs.map((l) => this.venues.get(l.venue).name))].join(' or ')} aren't available yet: place a practice bet instead.`,
      );
    const route =
      legs.length > 1
        ? await this.compare.bestPrice(legs, pick.amountUsd)
        : null;
    const chosen = route ? legs.find((l) => l.venue === route.best) : legs[0];
    if (!chosen)
      throw new ToolInputError(
        'None of these venues can fill that bet right now.',
      );
    const reply = this.replyOf(userId, message);
    const bet = { ...chosen, amountUsd: pick.amountUsd };
    return {
      paper: pick.paper,
      route: route?.quotes ?? null,
      ...(pick.paper
        ? await this.predictions.paperBuy(reply, bet)
        : await this.live.bet(reply, bet)),
    };
  }

  async place(
    userId: string,
    pick: {
      messageId: string;
      toolCallId: string;
      marketId: string;
      outcome: string;
      amountUsd: number;
      paper: boolean;
    },
  ) {
    const message = await this.messageOf(userId, pick.messageId);
    const part = (message.parts as CardPart[]).find(
      (p) =>
        CARD_TOOLS.includes(p.type ?? '') &&
        p.toolCallId === pick.toolCallId &&
        p.state === 'output-available',
    );
    const output = part?.output;
    // Each market with the venue it was shown from (cards before venues: Polymarket).
    const shown = [
      ...(output?.events ?? []).flatMap((e) =>
        (e.markets ?? []).map((m) => ({
          market: m,
          venue: e.venue ?? output?.venue ?? 'polymarket',
        })),
      ),
      ...(output?.market
        ? [{ market: output.market, venue: output.venue ?? 'polymarket' }]
        : []),
    ].find((s) => s.market.id === pick.marketId);
    if (!shown) throw new NotFoundException('Market not found');
    const wanted = pick.outcome.trim().toLowerCase();
    if (!shown.market.outcomes?.some((o) => o.name?.toLowerCase() === wanted))
      throw new ToolInputError(`That card has no outcome "${pick.outcome}".`);

    const reply = this.replyOf(userId, message);
    const bet = {
      venue: shown.venue,
      marketId: pick.marketId,
      outcome: pick.outcome,
      amountUsd: pick.amountUsd,
    };
    return {
      paper: pick.paper,
      ...(pick.paper
        ? await this.predictions.paperBuy(reply, bet)
        : await this.live.bet(reply, bet)),
    };
  }

  /** The user's own saved reply the card is in. */
  private async messageOf(userId: string, messageId: string) {
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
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
      throw new NotFoundException('Market not found');
    return message;
  }

  /** The bet is the agent's whose card it was, in that chat. */
  private replyOf(userId: string, message: CardMessage) {
    const { conversation } = message;
    const metadata = message.metadata as { agentId?: string } | null;
    return {
      organisationId: conversation.organisationId,
      userId,
      agentId: metadata?.agentId ?? conversation.agentId,
      conversationId: conversation.id,
    };
  }
}
