import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import { IntegrationTools } from '../integration-tools.js';
import { Cow, type CowOrderInput } from './cow.service.js';
import { COW_CHAINS } from './cow-network.js';

const CHAIN = {
  type: 'string',
  enum: COW_CHAINS,
  description:
    "The network, on the user's Privy wallet: ethereum, base, arbitrum or polygon",
} as const;

const ORDER = objectSchema<CowOrderInput>(
  {
    chain: CHAIN,
    from: {
      type: 'string',
      description:
        'The token to sell: its symbol (e.g. "USDC", "WETH") or contract address. Not the coin itself (ETH): sell WETH.',
      maxLength: 42,
    },
    to: {
      type: 'string',
      description:
        'The token to buy: its symbol (e.g. "USDC", "WETH", or "ETH" itself) or contract address',
      maxLength: 42,
    },
    amount: {
      type: 'string',
      description: 'How much of the token sold, as a plain number, e.g. "5"',
      maxLength: 40,
    },
    limitPrice: {
      type: 'string',
      description:
        'For a limit order: the least to get for 1 of the token sold, in the token bought, as a plain number (e.g. "2600" to sell WETH at 2,600 USDC or better). Leave out for a market order.',
      maxLength: 40,
    },
    expiresInHours: {
      type: 'number',
      description:
        'For a limit order: how long it stays open, in hours, up to 2160 (90 days). A week if not given.',
    },
    maxSlippagePercent: {
      type: 'number',
      description:
        'For a market order: how far under the price now it may fill, in percent, from 0.01 to 5. 0.5 if not given.',
    },
  },
  ['chain', 'from', 'to', 'amount'],
);

/**
 * CoW Protocol's functions: a quote, placing an order (asks the user
 * first; placed once approved by CowActions), the wallet's orders, and
 * cancelling one.
 */
@Injectable()
@Can.Anyone()
export class CowTools {
  constructor(
    private readonly cow: Cow,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly orders: TradeOrdersService,
  ) {}

  @AgentFunction({
    name: 'cow_get_quote',
    description:
      "The price now on CoW Protocol and what an order would be, without placing anything: what the amount gets at the market, the network's cost (paid out of the trade), and for a limit order (limitPrice) the least it gets and whether it would fill right away. From the user's Privy wallet on Ethereum, Base, Arbitrum or Polygon.",
    inputSchema: ORDER,
  })
  quote(input: CowOrderInput, ctx: AgentFunctionContext) {
    return this.runner.run('cow_get_quote', ctx, () =>
      this.cow.quote(currentReply().userId, input),
    );
  }

  @AgentFunction({
    name: 'cow_place_order',
    description:
      'Asks the user to approve an order on CoW Protocol from their Privy wallet: a market order (no limitPrice: fills within about 30 minutes, at least at the price now less the slippage) or a limit order (limitPrice: fills when the market reaches that price or better, open for expiresInHours). They see a card with what they sell, the least they get, and when it expires. Only what the user asked for. It answers "pending"; once approved the order is placed (no gas, but a one-time token approval may be sent first) and you are told its id and link. It fills later: makbots watches it and posts in this chat when it fills, expires or is cancelled elsewhere, and the user can see and cancel it under Apps → CoW Protocol. What is bought arrives in the wallet.',
    inputSchema: ORDER,
  })
  place(input: CowOrderInput, ctx: AgentFunctionContext) {
    return this.runner.run('cow_place_order', ctx, async () => {
      const reply = currentReply();
      const review = await this.cow.review(reply.userId, input);
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'cow_place_order',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }

  @AgentFunction({
    name: 'cow_list_orders',
    description:
      "The user's recent CoW Protocol orders from their Privy wallet, newest first: each one's status (open, fulfilled, cancelled, expired), what it sells, the least it gets, what has filled, when it expires, and its link. On one network, or every one CoW runs on if not given.",
    inputSchema: objectSchema<{ chain?: string }>({ chain: CHAIN }, []),
  })
  list(input: { chain?: string }, ctx: AgentFunctionContext) {
    return this.runner.run('cow_list_orders', ctx, () =>
      this.cow.orders(currentReply().userId, input.chain),
    );
  }

  @AgentFunction({
    name: 'cow_cancel_order',
    description:
      "Cancels one of the user's open CoW Protocol orders (by its orderId from cow_list_orders): signed by the wallet, no gas. Only when the user asks. Best effort: an order a solver is already filling may still fill.",
    inputSchema: objectSchema<{ chain: string; orderId: string }>(
      {
        chain: CHAIN,
        orderId: {
          type: 'string',
          description: "The order's id (0x followed by 112 hex characters)",
          maxLength: 114,
        },
      },
      ['chain', 'orderId'],
    ),
  })
  cancel(input: { chain: string; orderId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('cow_cancel_order', ctx, async () => {
      const result = await this.cow.cancel(
        currentReply().userId,
        input.chain,
        input.orderId,
      );
      // Cancelled on the user's word: no "cancelled elsewhere" notice later.
      await this.orders.cancelledHere('cow', input.chain, input.orderId);
      return result;
    });
  }
}
