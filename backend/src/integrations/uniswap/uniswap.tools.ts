import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import { CHAIN_KEYS } from '../altana/altana-network.js';
import { UNISWAP } from './uniswap-network.js';
import { UniswapService, type Trade } from './uniswap.service.js';

/** The networks Uniswap runs on, as the agent names them. */
const UNISWAP_CHAINS = CHAIN_KEYS.filter((k) => UNISWAP[k]);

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
 * approved it's made with the wallet's key on the user's Altana wallet
 * (UniswapActions). Run through IntegrationTools (no access: it's asked for).
 */
@Injectable()
@Can.Anyone()
export class UniswapTools {
  constructor(
    private readonly uniswap: UniswapService,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'uniswap_list_tokens',
    description:
      "The tokens you can swap on a network with the user's Altana wallet: the ones you may sell, with what the wallet holds of each, and known tokens to buy.",
    inputSchema: objectSchema<{ chain: string }>({ chain: CHAIN }, ['chain']),
  })
  listTokens(input: { chain: string }, ctx: AgentFunctionContext) {
    return this.runner.run('uniswap_list_tokens', ctx, () => {
      const { userId, agentId } = currentReply();
      return this.uniswap.tokens(userId, agentId, input.chain);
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
      'Asks the user to approve a swap on Uniswap from their Altana wallet: they see a card with the whole quote (what they pay and get, the least they\'d get, the price impact and fees). Only what the user asked for. It answers "pending": the swap is made once they approve, from the wallet, at least at the least shown, and you will be told the outcome. Sell only the tokens you may send, or another the wallet holds by its contract address (approving adds it), within your spending limit; what you buy stays in the wallet.',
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
