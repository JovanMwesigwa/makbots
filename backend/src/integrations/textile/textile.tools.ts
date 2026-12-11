import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import { SwapSources } from '../swaps/swap-sources.js';
import { TEXTILE_APP } from './textile.integration.js';
import { networksOf, WALLET_INPUT, type WalletKind } from '../wallets/dapp.js';
import { TEXTILE_DAPP } from './textile-network.js';
import { TextileService, type FxTrade } from './textile.service.js';

/** The networks Textile settles on, with any of the user's wallets, as the agent names them. */
const TEXTILE_CHAINS = networksOf(TEXTILE_DAPP);

const CHAIN = {
  type: 'string',
  enum: TEXTILE_CHAINS,
  description: 'The network to swap on',
} as const;

const TRADE_SCHEMA = objectSchema<FxTrade>(
  {
    chain: CHAIN,
    from: {
      type: 'string',
      description:
        'The token to sell: its symbol (e.g. "USDT", "cNGN") or contract address (one not added to the app is added when the user approves)',
      maxLength: 42,
    },
    to: {
      type: 'string',
      description:
        'The token to buy: its symbol (e.g. "cNGN") or contract address',
      maxLength: 42,
    },
    amount: {
      type: 'string',
      description:
        'How much of the token sold, Textile\'s fee included, as a plain number, e.g. "5"',
      maxLength: 40,
    },
    maxSlippagePercent: {
      type: 'number',
      description:
        'How far the price when it runs may come in under the quote, in percent, from 0.01 to 5. 1 if not given.',
    },
    wallet: WALLET_INPUT,
  },
  ['chain', 'from', 'to', 'amount'],
);

/**
 * The agent functions for Textile FX: the pairs it trades, a quote with
 * everything to check before swapping, and the swap, which asks the user
 * first (ApprovalsService): a checkout card, and once approved it's made
 * with the wallet's key at a firm price then (TextileActions). Run through
 * IntegrationTools (no access: it's asked for).
 */
@Injectable()
@Can.Anyone()
export class TextileTools implements OnModuleInit {
  constructor(
    private readonly textile: TextileService,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly swaps: SwapSources,
  ) {}

  /** Compared with the other swap apps by find_best_swap. */
  onModuleInit() {
    this.swaps.register({
      app: 'textile',
      name: 'Textile',
      chains: TEXTILE_APP.chains,
      quoteTool: 'textile_get_quote',
      swapTool: 'textile_swap',
      offer: (userId, agentId, ask) => this.textile.offer(userId, agentId, ask),
    });
  }

  @AgentFunction({
    name: 'textile_list_pairs',
    description:
      "The currency pairs Textile FX trades on a network (local stablecoins like cNGN, IDRX, wBRL, wARS, wCOP for USDT or USDC, and back), with the least and most each takes, and what the user's wallet there (Altana or Privy) holds of them.",
    inputSchema: objectSchema<{ chain: string; wallet?: WalletKind }>(
      { chain: CHAIN, wallet: WALLET_INPUT },
      ['chain'],
    ),
  })
  listPairs(
    input: { chain: string; wallet?: WalletKind },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('textile_list_pairs', ctx, () => {
      const { userId } = currentReply();
      return this.textile.pairs(userId, input.chain, input.wallet);
    });
  }

  @AgentFunction({
    name: 'textile_get_quote',
    description:
      "Everything to check before a currency swap on Textile FX, without sending anything: what you'd get at market makers' prices now, the rate, Textile's fee (in the price), the least you'd get, the network fee, and whether you can make the swap (and why not). Always get a quote and tell the user the price before swapping.",
    inputSchema: TRADE_SCHEMA,
  })
  getQuote(input: FxTrade, ctx: AgentFunctionContext) {
    return this.runner.run('textile_get_quote', ctx, () => {
      const { userId, agentId } = currentReply();
      return this.textile.quote(userId, agentId, input);
    });
  }

  @AgentFunction({
    name: 'textile_swap',
    description:
      'Asks the user to approve a currency swap on Textile FX from their wallet: they see a card with the quote (what they pay and get, the least they\'d get, the fees). Only what the user asked for. It answers "pending": once they approve, the makers\' firm price then is taken, never under the least shown, from the wallet, and you will be told the outcome. Sell only the tokens you may send, or another the wallet holds by its contract address (approving adds it), within your spending limit; what you buy stays in the wallet.',
    inputSchema: TRADE_SCHEMA,
  })
  swap(input: FxTrade, ctx: AgentFunctionContext) {
    return this.runner.run('textile_swap', ctx, async () => {
      const reply = currentReply();
      const review = await this.textile.review(
        reply.userId,
        reply.agentId,
        input,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'textile_swap',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
