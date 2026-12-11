import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import { SwapSources } from '../swaps/swap-sources.js';
import { WALLET_INPUT } from '../wallets/dapp-wallets.js';
import { ZeroX, type ZeroXTrade } from './zerox.service.js';
import { ZEROX_CHAINS } from './zerox-network.js';

const SCHEMA = objectSchema<ZeroXTrade>(
  {
    chain: {
      type: 'string',
      enum: ZEROX_CHAINS,
      description:
        "The network to swap on: Ethereum or Base on the user's Privy wallet; Ethereum on their Altana wallet",
    },
    from: {
      type: 'string',
      description:
        'The token to sell: its symbol (e.g. "USDC", "WETH") or contract address',
      maxLength: 42,
    },
    to: {
      type: 'string',
      description:
        'The token to buy: its symbol (e.g. "USDC", "WETH"; on the Privy wallet also "ETH") or contract address',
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
 * 0x's swap functions: a quote, and the swap, which asks the user first
 * and is made from the wallet once approved (ZeroXActions), after it's
 * checked and run without sending. Also a swap source for find_best_swap.
 */
@Injectable()
@Can.Anyone()
export class ZeroXTools implements OnModuleInit {
  constructor(
    private readonly zerox: ZeroX,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly swaps: SwapSources,
  ) {}

  /** Compared with the other swap apps by find_best_swap; each price says which wallet. */
  onModuleInit() {
    this.swaps.register({
      app: 'zerox',
      name: '0x',
      chains: ZEROX_CHAINS,
      quoteTool: 'zerox_swap_quote',
      swapTool: 'zerox_swap',
      offer: (userId, agentId, ask) => this.zerox.offer(userId, agentId, ask),
    });
  }

  @AgentFunction({
    name: 'zerox_swap_quote',
    description:
      "Everything to check before a swap through 0x, without sending anything: what you'd get, the rate, the least at your slippage, 0x's fee, the network fee, which wallet it's from, any token tax, and whether you can make the swap (and why not). On Ethereum or Base from the user's Privy wallet, or Ethereum from their Altana wallet. Any token by contract address, including newer ones on Base.",
    inputSchema: SCHEMA,
  })
  quote(input: ZeroXTrade, ctx: AgentFunctionContext) {
    return this.runner.run('zerox_swap_quote', ctx, () => {
      const { userId, agentId } = currentReply();
      return this.zerox.quote(userId, agentId, input);
    });
  }

  @AgentFunction({
    name: 'zerox_swap',
    description:
      'Asks the user to approve a swap through 0x from their wallet: they see a card with what they pay and get, and the least they\'d get. Only what the user asked for. It answers "pending": the swap is made once they approve, at least at the least shown (from the Altana wallet, within your spending limit), and you will be told the outcome. What you buy stays in the wallet.',
    inputSchema: SCHEMA,
  })
  swap(input: ZeroXTrade, ctx: AgentFunctionContext) {
    return this.runner.run('zerox_swap', ctx, async () => {
      const reply = currentReply();
      const review = await this.zerox.review(
        reply.userId,
        reply.agentId,
        input,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'zerox_swap',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
