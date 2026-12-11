import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import {
  PRIVY_RELAY_ORIGINS,
  RELAY_DESTINATION_KEYS,
  RELAY_ORIGINS,
} from './relay-network.js';
import { RelayBridge, type RelayBridgeInput } from './relay.service.js';

/** The networks money can leave from: the Altana wallet's, and the Privy wallet's. */
export const ORIGINS = [...new Set([...RELAY_ORIGINS, ...PRIVY_RELAY_ORIGINS])];

/** Which wallet: only needed where both are on the network (Ethereum). */
import { WALLET_INPUT } from '../wallets/dapp-wallets.js';

export { WALLET_INPUT };

const SCHEMA = objectSchema<RelayBridgeInput>(
  {
    from: {
      type: 'string',
      enum: ORIGINS,
      description:
        "The network it leaves from: Celo, BNB Chain or Ethereum from the user's Altana wallet; Ethereum, Base, Arbitrum, Optimism or Polygon from their Privy wallet",
    },
    to: {
      type: 'string',
      enum: RELAY_DESTINATION_KEYS,
      description: 'The chain it arrives on',
    },
    asset: {
      type: 'string',
      description: 'What to move: "USDC" or "USDT"',
      maxLength: 10,
    },
    amount: {
      type: 'string',
      description: 'How much, as a plain number, e.g. "25"',
      maxLength: 40,
    },
    receive: {
      type: 'string',
      description:
        'Only if the user asks for the other one: "USDC" or "USDT" to arrive as. Leave it out for the same coin (Tron only has USDT).',
      maxLength: 10,
    },
    recipient: {
      type: 'string',
      description:
        "Only when the user gives one: the address it goes to on the other chain. Leave it out to move it to the user's own wallet there.",
      maxLength: 64,
    },
    maxSlippagePercent: {
      type: 'number',
      description:
        'The most less than quoted that may arrive, in percent, from 0.01 to 5. 1 if not given.',
    },
    wallet: WALLET_INPUT,
  },
  ['from', 'to', 'asset', 'amount'],
);

/**
 * Relay's bridge functions: what a bridge would cost, and making one (only
 * asks; it's made from the wallet once the user approves the card in the
 * chat, RelayBridgeActions). From whichever of the user's wallets is on
 * the network it leaves from.
 */
@Injectable()
@Can.Anyone()
export class RelayBridgeTools {
  constructor(
    private readonly bridge: RelayBridge,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'relay_bridge_quote',
    description:
      "Quotes moving USDC or USDT from the user's wallet to another chain with Relay: how much would arrive, the least, the fees in USD, how long it takes, which wallet it leaves from, and whether you can make it (and why not). Changes nothing. It leaves from the user's Altana wallet (Celo, BNB Chain, Ethereum) or Privy wallet (Ethereum, Base, Arbitrum, Optimism, Polygon), whichever is on that network, and arrives in the user's own wallet on the other chain unless they give an address. One coin can arrive as the other (e.g. USDT as USDC where there's no USDT): when Relay can't do that in one move, it swaps on the way out first, and the quote says how (route) and what stays in the wallet. Always quote and tell the user before bridging.",
    inputSchema: SCHEMA,
  })
  quote(input: RelayBridgeInput, ctx: AgentFunctionContext) {
    return this.runner.run('relay_bridge_quote', ctx, async () => {
      const { userId, agentId } = currentReply();
      return this.bridge.quote(
        userId,
        agentId,
        await this.bridge.plan(userId, input),
      );
    });
  }

  @AgentFunction({
    name: 'relay_bridge_send',
    description:
      'Asks the user to approve moving USDC or USDT across chains from their wallet with Relay: they see a card with what leaves, what arrives (estimated, and the least) and the fees. Only what the user asked for. It answers "pending": it\'s made once they approve (from the Altana wallet, within your spending limit), and you will be told the outcome (it usually arrives within seconds). It can\'t be undone.',
    inputSchema: SCHEMA,
  })
  send(input: RelayBridgeInput, ctx: AgentFunctionContext) {
    return this.runner.run('relay_bridge_send', ctx, async () => {
      const reply = currentReply();
      const plan = await this.bridge.plan(reply.userId, input);
      const review = await this.bridge.review(
        reply.userId,
        reply.agentId,
        plan,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'relay_bridge_send',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
