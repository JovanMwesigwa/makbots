import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { ToolInputError } from '../integration-tools.js';
import { PolymarketLive } from './polymarket-live.js';
import { Polymarket, VENUE } from './polymarket.service.js';

/** The tools whose cards show markets to bet on. */
const CARD_TOOLS = [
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
  output?: { events?: { markets?: CardMarket[] }[]; market?: CardMarket };
}

/**
 * Bets placed from an odds card in the chat, on paper or live: the user's
 * tap is the approval. The market must be one the card showed (read from
 * the saved reply, never trusted from the request), and the bet is the
 * agent's whose card it was, in that chat: it settles and reports there.
 * A live bet is still held to that agent's betting rules.
 */
@Injectable()
export class PolymarketCardBets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly polymarket: Polymarket,
    private readonly live: PolymarketLive,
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
    const shown = [
      ...(part?.output?.events ?? []).flatMap((e) => e.markets ?? []),
      ...(part?.output?.market ? [part.output.market] : []),
    ].find((m) => m.id === pick.marketId);
    if (!shown) throw new NotFoundException('Market not found');
    const wanted = pick.outcome.trim().toLowerCase();
    if (!shown.outcomes?.some((o) => o.name?.toLowerCase() === wanted))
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
      marketId: pick.marketId,
      outcome: pick.outcome,
      amountUsd: pick.amountUsd,
    };
    return {
      venue: VENUE,
      venueName: 'Polymarket',
      paper: pick.paper,
      ...(pick.paper
        ? await this.polymarket.paperBuy(reply, bet)
        : await this.live.bet(reply, bet)),
    };
  }
}
