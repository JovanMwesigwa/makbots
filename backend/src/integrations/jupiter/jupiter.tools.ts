import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import { SwapSources } from '../swaps/swap-sources.js';
import { SOLANA } from '../wallet/wallet-network.js';
import { Jupiter, type JupiterTrade } from './jupiter.service.js';

const TRADE = objectSchema<JupiterTrade>(
  {
    from: {
      type: 'string',
      description:
        'The token to sell: "SOL", "USDC", another verified token\'s symbol (e.g. "JUP"), or a mint address',
      maxLength: 44,
    },
    to: {
      type: 'string',
      description: 'The token to buy: a symbol or mint address, as for from',
      maxLength: 44,
    },
    amount: {
      type: 'string',
      description: 'How much of the token sold, as a plain number, e.g. "0.5"',
      maxLength: 40,
    },
    maxSlippagePercent: {
      type: 'number',
      description:
        'Only when the user asks for one: the most the price may move against them, in percent, from 0.01 to 5. Left out, Jupiter estimates it for the swap (usually the better choice).',
    },
  },
  ['from', 'to', 'amount'],
);

/**
 * Jupiter's agent functions: finding tokens, a price, and the swap, which
 * asks the user first and is made from their Solana wallet once approved
 * (JupiterActions). Also find_best_swap's source on Solana.
 */
@Injectable()
@Can.Anyone()
export class JupiterTools implements OnModuleInit {
  constructor(
    private readonly jupiter: Jupiter,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly swaps: SwapSources,
  ) {}

  onModuleInit() {
    this.swaps.register({
      app: 'jupiter',
      name: 'Jupiter',
      wallet: 'Privy',
      chains: [SOLANA.key],
      quoteTool: 'jupiter_get_quote',
      swapTool: 'jupiter_swap',
      offer: (userId, _agentId, ask) =>
        this.jupiter.offer(userId, {
          from: ask.from,
          to: ask.to,
          amount: ask.amount,
        }),
    });
  }

  @AgentFunction({
    name: 'jupiter_search_tokens',
    description:
      "Finds Solana tokens by name, symbol or mint address on Jupiter: each one's symbol, mint, whether Jupiter has verified it, its organic score (how genuine its trading is), price and liquidity. Use it before swapping a token that isn't SOL or USDC, to get the right one: anyone can name a token anything.",
    inputSchema: objectSchema<{ query: string }>(
      {
        query: {
          type: 'string',
          description:
            'A name, symbol or mint address, e.g. "jupiter" or "JUP"',
          maxLength: 64,
        },
      },
      ['query'],
    ),
  })
  searchTokens({ query }: { query: string }, ctx: AgentFunctionContext) {
    return this.runner.run('jupiter_search_tokens', ctx, () =>
      this.jupiter.search(query),
    );
  }

  @AgentFunction({
    name: 'jupiter_get_quote',
    description:
      "Everything to check before a swap on Solana through Jupiter, without sending anything: what you'd get, the rate, the least, the price impact, the fees, and whether the user's Privy wallet can make it now (and why not). From the user's Solana wallet in their Privy app.",
    inputSchema: TRADE,
  })
  quote(input: JupiterTrade, ctx: AgentFunctionContext) {
    return this.runner.run('jupiter_get_quote', ctx, () =>
      this.jupiter.quote(currentReply().userId, input),
    );
  }

  @AgentFunction({
    name: 'jupiter_swap',
    description:
      'Asks the user to approve a swap on Solana through Jupiter, from their Privy wallet: they see a card with what they pay and get, and the least they\'d get. Only what the user asked for. It answers "pending": the swap is made once they approve, never for less than the least shown, and you will be told the outcome. What it buys stays in the wallet.',
    inputSchema: TRADE,
  })
  swap(input: JupiterTrade, ctx: AgentFunctionContext) {
    return this.runner.run('jupiter_swap', ctx, async () => {
      const reply = currentReply();
      const review = await this.jupiter.review(reply.userId, input);
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'jupiter_swap',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
