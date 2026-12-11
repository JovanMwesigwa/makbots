import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import {
  BRIDGE_CHAINS,
  PrivyBridge,
  type BridgeInput,
} from './privy-bridge.service.js';

const INPUT = {
  from: {
    type: 'string',
    enum: [...BRIDGE_CHAINS],
    description: 'The chain the money leaves from',
  },
  to: {
    type: 'string',
    enum: [...BRIDGE_CHAINS],
    description: 'The chain it arrives on',
  },
  asset: {
    type: 'string',
    description:
      'What to move: "USDC" (any of the chains) or "ETH" (Ethereum, Base, Arbitrum)',
    maxLength: 10,
  },
  amount: {
    type: 'string',
    description: 'How much, as a plain number, e.g. "25" or "0.01"',
    maxLength: 40,
  },
  recipient: {
    type: 'string',
    description:
      "Only when the user gives one: the address it goes to on the other chain. Leave it out to move it to the user's own wallet there.",
    maxLength: 64,
  },
} as const;

/**
 * Privy Bridge's agent functions: what a bridge would cost, and making one
 * (only asks; it's made once the user approves the card in the chat).
 */
@Injectable()
@Can.Anyone()
export class PrivyBridgeTools {
  constructor(
    private readonly bridge: PrivyBridge,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'privy_bridge_quote',
    description:
      "Quotes moving money from the user's Privy wallet on one chain to another with Privy Bridge (EVM chains and Solana, either way): how much would arrive and the fees in USD. Changes nothing. USDC goes between Ethereum, Base, Arbitrum, Polygon and Solana; ETH between Ethereum, Base and Arbitrum. It arrives in the user's own wallet on the other chain unless they give an address.",
    inputSchema: objectSchema<BridgeInput>(INPUT, [
      'from',
      'to',
      'asset',
      'amount',
    ]),
  })
  quote(input: BridgeInput, ctx: AgentFunctionContext) {
    return this.runner.run('privy_bridge_quote', ctx, async () => {
      const { userId } = currentReply();
      return this.bridge.quote(userId, await this.bridge.plan(userId, input));
    });
  }

  @AgentFunction({
    name: 'privy_bridge_send',
    description:
      'Asks the user to approve moving money across chains from their Privy wallet with Privy Bridge: they see a card with what leaves, what arrives (estimated) and the fees. Only what the user asked for. It answers "pending": it\'s made once they approve, and you will be told the outcome (it usually arrives within a minute). It can\'t be undone.',
    inputSchema: objectSchema<BridgeInput>(INPUT, [
      'from',
      'to',
      'asset',
      'amount',
    ]),
  })
  send(input: BridgeInput, ctx: AgentFunctionContext) {
    return this.runner.run('privy_bridge_send', ctx, async () => {
      const reply = currentReply();
      const plan = await this.bridge.plan(reply.userId, input);
      const checkout = await this.bridge.checkout(reply.userId, plan);
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'privy_bridge_send',
        input: { ...plan, checkout },
        title: `Bridge ${plan.amount} ${plan.asset}`,
        detail: [
          `${plan.amount} ${plan.asset}, ${checkout.from.name} → ${checkout.to.name}`,
          `About ${checkout.receive.amount} ${plan.asset} arrives, fees ${checkout.fees}`,
          `To: ${plan.recipient}`,
        ].join('\n'),
      });
    });
  }
}
