import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ToolInputError } from '../integration-tools.js';
import { PredictionLive } from './prediction-live.js';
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
  };
}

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
  ) {}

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
      throw new NotFoundException('Market not found');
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

    const { conversation } = message;
    const metadata = message.metadata as { agentId?: string } | null;
    const reply = {
      organisationId: conversation.organisationId,
      userId,
      agentId: metadata?.agentId ?? conversation.agentId,
      conversationId: conversation.id,
    };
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
}
