import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import { SwapSources } from '../swaps/swap-sources.js';
import { RelaySwap, type RelayTrade } from './relay-swap.service.js';
import { ORIGINS, WALLET_INPUT } from './relay.tools.js';

const SCHEMA = objectSchema<RelayTrade>(
  {
    chain: {
      type: 'string',
      enum: ORIGINS,
      description:
        "The network to swap on: Celo, BNB Chain or Ethereum on the user's Altana wallet; Ethereum, Base, Arbitrum, Optimism or Polygon on their Privy wallet",
    },
    from: {
      type: 'string',
      description:
        'The token to sell: its symbol (e.g. "USDT") or contract address',
      maxLength: 42,
    },
    to: {
      type: 'string',
      description:
        'The token to buy: its symbol (e.g. "USDC", "WETH"; on the Privy wallet also its coin, "ETH" or "POL") or contract address',
      maxLength: 42,
    },
    amount: {
      type: 'string',
      description: 'How much of the token sold, as a plain number, e.g. "5"',
      maxLength: 40,
    },
    maxSlippagePercent: {
      type: 'number',
      description:
        'The most the price may move against you, in percent, from 0.01 to 5. 1 if not given.',
    },
    wallet: WALLET_INPUT,
  },
  ['chain', 'from', 'to', 'amount'],
);

/**
 * Relay's swap functions: a quote, and the swap, which asks the user first
 * and is made from the wallet once approved (RelaySwapActions), after it's
 * checked and run without sending. From whichever of the user's wallets is
 * on the network. Also a swap source for find_best_swap.
 */
@Injectable()
@Can.Anyone()
export class RelaySwapTools implements OnModuleInit {
  constructor(
    private readonly relay: RelaySwap,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly swaps: SwapSources,
  ) {}

  /** Compared with the other swap apps by find_best_swap; each price says which wallet. */
  onModuleInit() {
    this.swaps.register({
      app: 'relay',
      name: 'Relay',
      chains: ORIGINS,
      quoteTool: 'relay_swap_quote',
      swapTool: 'relay_swap',
      offer: (userId, agentId, ask) => this.relay.offer(userId, agentId, ask),
    });
  }

  @AgentFunction({
    name: 'relay_swap_quote',
    description:
      "Everything to check before a swap through Relay, without sending anything: what you'd get, the rate, the least at your slippage, Relay's fee, which wallet it's from, and whether you can make the swap (and why not). From the user's Altana wallet (Celo, BNB Chain, Ethereum) or Privy wallet (Ethereum, Base, Arbitrum, Optimism, Polygon), whichever is on that network. On the Privy wallet it can buy the network's coin (ETH, POL), which pays its fees.",
    inputSchema: SCHEMA,
  })
  quote(input: RelayTrade, ctx: AgentFunctionContext) {
    return this.runner.run('relay_swap_quote', ctx, () => {
      const { userId, agentId } = currentReply();
      return this.relay.quote(userId, agentId, input);
    });
  }

  @AgentFunction({
    name: 'relay_swap',
    description:
      'Asks the user to approve a swap through Relay from their wallet: they see a card with what they pay and get, and the least they\'d get. Only what the user asked for. It answers "pending": the swap is made once they approve, at least at the least shown (from the Altana wallet, within your spending limit), and you will be told the outcome. What you buy stays in the wallet.',
    inputSchema: SCHEMA,
  })
  swap(input: RelayTrade, ctx: AgentFunctionContext) {
    return this.runner.run('relay_swap', ctx, async () => {
      const reply = currentReply();
      const review = await this.relay.review(
        reply.userId,
        reply.agentId,
        input,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'relay_swap',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
