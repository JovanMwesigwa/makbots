import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import { walletNetwork } from './wallet-network.js';
import {
  ASSETS,
  isAddress,
  parseUnits,
  toUnits,
  Wallets,
  type Asset,
  type Payment,
} from './wallet.client.js';

/** Where to get test money on the test network. */
const TEST_FUNDS =
  'Free test USDC: https://faucet.circle.com (choose Base Sepolia). Free test ETH: https://portal.cdp.coinbase.com/products/faucet';

/**
 * The agent functions for the user's wallet (wallet.client.ts): what's in
 * it, and paying from it. An agent gets them when the user has granted it
 * (GrantsService), run through IntegrationTools (no access: it's asked
 * for). Paying only asks (ApprovalsService): it's sent once the user
 * approves it in the chat, exactly as shown.
 */
@Injectable()
@Can.Anyone()
export class WalletTools {
  constructor(
    private readonly wallets: Wallets,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'wallet_get_balance',
    description:
      "The user's wallet: its address (where anyone can send money to it), the network it's on, and how much ETH and USDC it holds. Other agents of the user's may use the same wallet.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  getBalance(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('wallet_get_balance', ctx, async () => {
      const wallet = await this.wallets.balances(currentReply().userId);
      return walletNetwork().key === 'base_sepolia'
        ? { ...wallet, testFunds: TEST_FUNDS }
        : wallet;
    });
  }

  @AgentFunction({
    name: 'wallet_send',
    description:
      'Asks the user to approve sending ETH or USDC from their wallet to an address. Only send what the user asked for, to an address they gave you. It answers "pending": it\'s sent only once they approve, exactly as asked, and you will be told the outcome (with a link to the transaction). It can\'t be undone.',
    inputSchema: objectSchema<Payment>(
      {
        asset: {
          type: 'string',
          description: 'What to send',
          enum: [...ASSETS],
        },
        amount: {
          type: 'string',
          description: 'How much, as a plain number, e.g. "5" or "0.01"',
          maxLength: 40,
        },
        to: {
          type: 'string',
          description: 'The address to send it to: 0x and 40 hex characters',
          maxLength: 42,
        },
      },
      ['asset', 'amount', 'to'],
    ),
  })
  send(input: Payment, ctx: AgentFunctionContext) {
    return this.runner.run('wallet_send', ctx, async () => {
      const payment = checkPayment(input);
      const wallet = await this.wallets.balances(currentReply().userId);
      if (payment.to.toLowerCase() === wallet.address.toLowerCase())
        throw new ToolInputError("That's the wallet's own address.");
      const has = wallet.balances[payment.asset];
      if (parseUnits(has, 18) < parseUnits(payment.amount, 18))
        throw new ToolInputError(
          `The wallet has only ${has} ${payment.asset} on ${wallet.network}.`,
        );
      if (wallet.balances.ETH === '0')
        throw new ToolInputError(
          `The wallet has no ETH on ${wallet.network} to pay the network fee. The user can send a little ETH to ${wallet.address}.`,
        );
      return this.approvals.request(currentReply(), {
        toolCallId: ctx.toolCallId,
        toolName: 'wallet_send',
        input: payment,
        title: `Send ${payment.amount} ${payment.asset}`,
        detail: describePayment(payment),
      });
    });
  }
}

/** The payment as it will be sent: a known asset, an amount it can have, a real address. */
function checkPayment(input: Payment): Payment {
  const asset = String(input.asset).toUpperCase() as Asset;
  if (!ASSETS.includes(asset))
    throw new ToolInputError(`Send one of: ${ASSETS.join(', ')}.`);
  const to = input.to.trim();
  if (!isAddress(to))
    throw new ToolInputError(
      `"${input.to}" isn't an address: it's 0x and 40 hex characters.`,
    );
  const amount = input.amount.trim();
  toUnits(amount, asset === 'ETH' ? 18 : 6);
  return { asset, amount, to };
}

/** What the user approves: how much, to whom, on which network. */
function describePayment(payment: Payment): string {
  return [
    `${payment.amount} ${payment.asset}`,
    `To: ${payment.to}`,
    `On: ${walletNetwork().name}`,
  ].join('\n');
}
