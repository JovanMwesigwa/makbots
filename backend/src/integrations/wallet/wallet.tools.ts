import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import {
  ALL_NETWORK_KEYS,
  DEPOSIT_NETWORK_KEYS,
  type DepositNetworkKey,
  TEST_FUNDS,
  cardNetwork,
  isSolanaAddress,
  SOLANA,
  walletNetworkNamed,
} from './wallet-network.js';
import {
  decimalsOf,
  fromUnits,
  PRIVY_FEE_SETTINGS,
  isAddress,
  USDC_DECIMALS,
  parseUnits,
  toUnits,
  Wallets,
  type Payment,
} from './wallet.client.js';

/** How the wallet pays network fees, for the agent to tell the user. */
const NETWORK_FEES = `Paid in each network's coin (ETH, POL, SOL), so the wallet needs a little of it on the network it sends on. On Ethereum, Base, Arbitrum, Optimism and Polygon, a send without enough of it uses Privy's fee sponsorship instead, if the user turned it on in their Privy app (${PRIVY_FEE_SETTINGS}): their Privy app pays ("Sponsor gas fees"), or the wallet pays in USDC ("Custom gas payment tokens"). makbots can't see or change that setting; it's in the Privy dashboard.`;

/**
 * The agent functions for the user's Privy wallet (wallet.client.ts): what's
 * in it on each network, and paying from it. An agent gets them when the
 * user has granted it (GrantsService), run through IntegrationTools (no
 * access: it's asked for). Paying only asks (ApprovalsService): it's sent
 * once the user approves it in the chat, exactly as shown.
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
      "The user's Privy wallet (in their own Privy app): its addresses (one EVM address, the same on Ethereum, Base, Arbitrum, Optimism, Polygon and Base Sepolia; a Solana address; and Sui and Tron addresses) where anyone can send money to it, and how much of each network's coin (ETH, POL, SOL) and USDC it holds on the EVM networks and Solana, network by network. It can't see balances or send on Sui or Tron yet. Other agents of the user's may use the same wallet.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  getBalance(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('wallet_get_balance', ctx, async () => ({
      ...(await this.wallets.balances(currentReply().userId)),
      networkFees: NETWORK_FEES,
      testFunds: TEST_FUNDS,
    }));
  }

  @AgentFunction({
    name: 'wallet_show_deposit',
    description:
      "Shows the user a card right here in the chat to deposit into their Privy wallet: its address on the network as a QR code, to scan or copy. Use it whenever they want to add funds, top up, deposit or receive money, or ask for the wallet's address to pay into, rather than writing the address out. Name the network when you know it (and the token, if it's one): the EVM networks share one address, while Solana, Sui and Tron each have their own, and money sent on the wrong network can be lost.",
    inputSchema: objectSchema<{ network?: DepositNetworkKey; token?: string }>(
      {
        network: {
          type: 'string',
          enum: [...DEPOSIT_NETWORK_KEYS],
          description: 'The network to deposit on',
        },
        token: {
          type: 'string',
          description: 'The token to deposit there, e.g. "USDC" or "SOL"',
          maxLength: 10,
        },
      },
      [],
    ),
  })
  showDeposit(
    input: { network?: DepositNetworkKey; token?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('wallet_show_deposit', ctx, () =>
      this.wallets.deposit(currentReply().userId, input ?? {}),
    );
  }

  @AgentFunction({
    name: 'wallet_send',
    description:
      "Asks the user to approve sending a network's coin (ETH; POL on Polygon; SOL on Solana) or USDC from their Privy wallet to an address, on one network (EVM networks take a 0x address, Solana a Solana address). Only send what the user asked for, to an address they gave you, on the network they meant (ask if it isn't clear). It answers \"pending\": it's sent only once they approve, exactly as asked, and you will be told the outcome (with a link to the transaction). It can't be undone.",
    inputSchema: objectSchema<Payment>(
      {
        network: {
          type: 'string',
          description: 'Which network to send on',
          enum: [...ALL_NETWORK_KEYS],
        },
        asset: {
          type: 'string',
          description:
            "What to send: the network's coin (ETH; POL on Polygon; SOL on Solana) or USDC",
          maxLength: 10,
        },
        amount: {
          type: 'string',
          description: 'How much, as a plain number, e.g. "5" or "0.01"',
          maxLength: 40,
        },
        to: {
          type: 'string',
          description:
            'The address to send it to: 0x and 40 hex characters on EVM networks, a Solana address on Solana',
          maxLength: 44,
        },
      },
      ['network', 'asset', 'amount', 'to'],
    ),
  })
  send(input: Payment, ctx: AgentFunctionContext) {
    return this.runner.run('wallet_send', ctx, async () => {
      const { payment, network } = checkPayment(input);
      const wallet = await this.wallets.balances(currentReply().userId);
      const own =
        network.key === SOLANA.key ? wallet.solanaAddress : wallet.address;
      if (payment.to.toLowerCase() === own.toLowerCase())
        throw new ToolInputError("That's the wallet's own address.");
      const there = wallet.networks.find((n) => n.network === network.key)!;
      const has = there.balances[payment.asset] ?? '0';
      if (parseUnits(has, 18) < parseUnits(payment.amount, 18))
        throw new ToolInputError(
          `The wallet has only ${has} ${payment.asset} on ${network.name}.`,
        );
      // No coin for the fee: on the EVM mainnets, Privy's fee sponsorship
      // may cover it (Wallets.send tries it); elsewhere it can't be sent.
      const evm = walletNetworkNamed(network.key);
      const sponsorable = !!evm && !evm.testnet;
      const noCoin =
        parseUnits(there.balances[network.native.symbol] ?? '0', 18) === 0n;
      if (noCoin && !sponsorable)
        throw new ToolInputError(
          `The wallet has no ${network.native.symbol} on ${network.name} to pay the network fee. The user can send a little ${network.native.symbol} there to ${own}.`,
        );
      const decimals =
        network.key === SOLANA.key && payment.asset === 'SOL'
          ? SOLANA.native.decimals
          : payment.asset === 'USDC'
            ? USDC_DECIMALS
            : 18;
      const after =
        parseUnits(has, decimals) - parseUnits(payment.amount, decimals);
      // The card in the chat: the payment, from which wallet, what's left.
      const checkout = {
        walletApp: 'wallet',
        chain: cardNetwork(network.key),
        wallet: own,
        token: { symbol: payment.asset, amount: payment.amount },
        to: payment.to,
        balanceAfter: `${fromUnits(after, decimals)} ${payment.asset}`,
        ...(noCoin && {
          networkFee: `Privy fee sponsorship (no ${network.native.symbol} in the wallet)`,
        }),
      };
      return this.approvals.request(currentReply(), {
        toolCallId: ctx.toolCallId,
        toolName: 'wallet_send',
        input: { ...payment, checkout },
        title: `Send ${payment.amount} ${payment.asset}`,
        detail: describePayment(payment, network),
      });
    });
  }
}

/** Where a payment goes, as checking and describing it need it. */
type Network = {
  key: Payment['network'];
  name: string;
  native: { symbol: string };
};

/** The payment as it will be sent: a known network and asset, an amount it can have, a real address there. */
function checkPayment(input: Payment): { payment: Payment; network: Network } {
  const key = String(input.network);
  const network: Network | undefined =
    key === SOLANA.key ? SOLANA : walletNetworkNamed(key);
  if (!network)
    throw new ToolInputError(`Send on one of: ${ALL_NETWORK_KEYS.join(', ')}.`);
  const asset = String(input.asset).trim().toUpperCase();
  const assets = [network.native.symbol, 'USDC'];
  if (!assets.includes(asset))
    throw new ToolInputError(
      `On ${network.name}, send one of: ${assets.join(', ')}.`,
    );
  const to = input.to.trim();
  if (network.key === SOLANA.key ? !isSolanaAddress(to) : !isAddress(to))
    throw new ToolInputError(
      network.key === SOLANA.key
        ? `"${input.to}" isn't a Solana address.`
        : `"${input.to}" isn't an address: it's 0x and 40 hex characters.`,
    );
  const amount = input.amount.trim();
  toUnits(
    amount,
    network.key === SOLANA.key
      ? asset === 'SOL'
        ? SOLANA.native.decimals
        : USDC_DECIMALS
      : decimalsOf(walletNetworkNamed(network.key)!, asset),
  );
  return { payment: { network: network.key, asset, amount, to }, network };
}

/** What the user approves: how much, to whom, on which network. */
function describePayment(payment: Payment, network: Network): string {
  return [
    `${payment.amount} ${payment.asset}`,
    `To: ${payment.to}`,
    `On: ${network.name}`,
  ].join('\n');
}
