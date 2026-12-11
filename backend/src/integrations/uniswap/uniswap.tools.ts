import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import { SwapSources } from '../swaps/swap-sources.js';
import { networksOf, WALLET_INPUT, type WalletKind } from '../wallets/dapp.js';
import { UNISWAP_DAPP } from './uniswap-network.js';
import { UniswapService, type Trade } from './uniswap.service.js';

/** The networks Uniswap runs on, with any of the user's wallets, as the agent names them. */
const UNISWAP_CHAINS = networksOf(UNISWAP_DAPP);

const CHAIN = {
  type: 'string',
  enum: UNISWAP_CHAINS,
  description: 'The network to swap on',
} as const;

const TRADE = {
  chain: CHAIN,
  from: {
    type: 'string',
    description:
      'The token to sell: its symbol (e.g. "USDC") or contract address (one not added to the app is added when the user approves)',
    maxLength: 42,
  },
  to: {
    type: 'string',
    description:
      'The token to buy: its symbol (e.g. "WETH", or "ETH" for the wrapped coin) or contract address',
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
      'The most the price may move against you before the swap, in percent, from 0.01 to 5. 1 if not given.',
  },
  wallet: WALLET_INPUT,
} as const;

const TRADE_SCHEMA = objectSchema<Trade>(TRADE, [
  'chain',
  'from',
  'to',
  'amount',
]);

/**
 * The agent functions for Uniswap: the tokens it can trade, a quote with
 * everything to check before swapping, and the swap, which asks the user
 * first (ApprovalsService): a checkout card with the whole quote, and once
 * approved it's made from the user's wallet on that network, Altana or
 * Privy (UniswapActions). Run through IntegrationTools (no access: it's asked for).
 */
@Injectable()
@Can.Anyone()
export class UniswapTools implements OnModuleInit {
  constructor(
    private readonly uniswap: UniswapService,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly swaps: SwapSources,
  ) {}

  /** Compared with the other swap apps by find_best_swap. */
  onModuleInit() {
    this.swaps.register({
      app: 'uniswap',
      name: 'Uniswap',
      chains: UNISWAP_CHAINS,
      quoteTool: 'uniswap_get_quote',
      swapTool: 'uniswap_swap',
      offer: (userId, agentId, ask) => this.uniswap.offer(userId, agentId, ask),
    });
  }

  @AgentFunction({
    name: 'uniswap_list_tokens',
    description:
      "The tokens you can swap on a network with the user's wallet there (Altana or Privy): the ones you may sell, with what the wallet holds of each, and known tokens to buy.",
    inputSchema: objectSchema<{ chain: string; wallet?: WalletKind }>(
      { chain: CHAIN, wallet: WALLET_INPUT },
      ['chain'],
    ),
  })
  listTokens(
    input: { chain: string; wallet?: WalletKind },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('uniswap_list_tokens', ctx, () => {
      const { userId } = currentReply();
      return this.uniswap.tokens(userId, input.chain, input.wallet);
    });
  }

  @AgentFunction({
    name: 'uniswap_get_quote',
    description:
      "Everything to check before a swap on Uniswap, without sending anything: what you'd get, the rate, the price impact, the least you'd get at your slippage, the pool and network fees, and whether you can make the swap (and why not). Always get a quote and tell the user the price before swapping.",
    inputSchema: TRADE_SCHEMA,
  })
  getQuote(input: Trade, ctx: AgentFunctionContext) {
    return this.runner.run('uniswap_get_quote', ctx, () => {
      const { userId, agentId } = currentReply();
      return this.uniswap.quote(userId, agentId, input);
    });
  }

  @AgentFunction({
    name: 'uniswap_swap',
    description:
      'Asks the user to approve a swap on Uniswap from their wallet on that network: they see a card with the whole quote (what they pay and get, the least they\'d get, the price impact and fees). Only what the user asked for. It answers "pending": the swap is made once they approve, from the wallet, at least at the least shown, and you will be told the outcome. Sell only the tokens you may use, or another the wallet holds by its contract address, within your spending limit; what you buy stays in the wallet.',
    inputSchema: TRADE_SCHEMA,
  })
  swap(input: Trade, ctx: AgentFunctionContext) {
    return this.runner.run('uniswap_swap', ctx, async () => {
      const reply = currentReply();
      const review = await this.uniswap.review(
        reply.userId,
        reply.agentId,
        input,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'uniswap_swap',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
