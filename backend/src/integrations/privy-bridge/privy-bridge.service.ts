import { Injectable } from '@nestjs/common';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import {
  cardNetwork,
  isSolanaAddress,
  SOLANA,
  WALLET_NETWORKS,
  walletNetworkNamed,
} from '../wallet/wallet-network.js';
import { isAddress, parseUnits, Wallets } from '../wallet/wallet.client.js';

/** The chains Privy bridges between (its transfer action's routes). */
export const BRIDGE_CHAINS = [
  'ethereum',
  'base',
  'arbitrum',
  'polygon',
  'solana',
] as const;
export type BridgeChain = (typeof BRIDGE_CHAINS)[number];

/**
 * What can cross, and where: USDC between any two of them; ETH (a coin
 * goes to the same coin) between the chains whose coin it is.
 */
const BRIDGE_ASSETS: Record<string, readonly BridgeChain[]> = {
  USDC: BRIDGE_CHAINS,
  ETH: ['ethereum', 'base', 'arbitrum'],
};

/** What the agent asks for. */
export type BridgeInput = {
  from: BridgeChain;
  to: BridgeChain;
  asset: string;
  amount: string;
  /** Where it arrives: the user's own wallet on `to` unless an address is given. */
  recipient?: string;
};

/** A bridge as it will be made: checked, with the wallets it goes between. */
export interface BridgePlan {
  from: BridgeChain;
  to: BridgeChain;
  asset: string;
  amount: string;
  recipient: string;
}

/** Privy's quote (POST /v1/wallets/{id}/transfer/quote). */
interface PrivyQuote {
  estimated_input_amount: string;
  estimated_output_amount: string;
  estimated_fees?: { type: string; amount: string }[];
  expires_at?: number;
}

/**
 * Bridging with Privy's transfer action on the user's Privy wallet: a
 * destination chain other than the source makes Privy route it through a
 * bridge. It sends from the wallet on the source chain (EVM or Solana) to
 * the user's own wallet on the other, unless they name an address.
 */
@Injectable()
export class PrivyBridge {
  constructor(private readonly wallets: Wallets) {}

  /** The bridge checked against the route table and the wallet's balance. */
  async plan(userId: string, input: BridgeInput): Promise<BridgePlan> {
    const from = String(input.from) as BridgeChain;
    const to = String(input.to) as BridgeChain;
    if (!BRIDGE_CHAINS.includes(from) || !BRIDGE_CHAINS.includes(to))
      throw new ToolInputError(
        `Privy Bridge goes between: ${BRIDGE_CHAINS.join(', ')}.`,
      );
    if (from === to)
      throw new ToolInputError(
        'That is the same chain: send it with the wallet instead.',
      );
    const asset = String(input.asset).trim().toUpperCase();
    const chains = BRIDGE_ASSETS[asset];
    if (!chains)
      throw new ToolInputError(
        `Privy Bridge moves ${Object.keys(BRIDGE_ASSETS).join(' or ')}.`,
      );
    if (!chains.includes(from) || !chains.includes(to))
      throw new ToolInputError(
        `${asset} crosses only between ${chains.map(nameOf).join(', ')}.`,
      );
    const amount = String(input.amount).trim();
    if (!/^\d+(\.\d+)?$/.test(amount) || parseUnits(amount, 18) === 0n)
      throw new ToolInputError(`"${input.amount}" isn't an amount.`);

    const balances = await this.wallets.balances(userId);
    const own = to === 'solana' ? balances.solanaAddress : balances.address;
    const recipient = input.recipient?.trim() || own;
    if (to === 'solana' ? !isSolanaAddress(recipient) : !isAddress(recipient))
      throw new ToolInputError(
        `"${recipient}" isn't an address on ${nameOf(to)}.`,
      );
    const there = balances.networks.find((n) => n.network === from)!;
    const has = there.balances[asset] ?? '0';
    if (parseUnits(has, 18) < parseUnits(amount, 18))
      throw new ToolInputError(
        `The wallet has only ${has} ${asset} on ${nameOf(from)}.`,
      );
    const coin =
      from === 'solana'
        ? SOLANA.native.symbol
        : walletNetworkNamed(from)!.native.symbol;
    if (parseUnits(there.balances[coin] ?? '0', 18) === 0n)
      throw new ToolInputError(
        `The wallet has no ${coin} on ${nameOf(from)} to pay the network fee.`,
      );
    return { from, to, asset, amount, recipient };
  }

  /** Privy's quote: what arrives, and the fees (in USD). */
  async quote(userId: string, plan: BridgePlan) {
    const { walletId } = await this.source(userId, plan.from);
    const quote = await this.wallets.post<PrivyQuote>(
      userId,
      `/v1/wallets/${walletId}/transfer/quote`,
      transferBody(plan),
    );
    const fees = (quote.estimated_fees ?? []).reduce(
      (sum, f) => sum + Number(f.amount || 0),
      0,
    );
    return {
      from: nameOf(plan.from),
      to: nameOf(plan.to),
      send: `${plan.amount} ${plan.asset}`,
      receive: `${quote.estimated_output_amount} ${plan.asset}`,
      fees: `$${fees.toFixed(2)}`,
      recipient: plan.recipient,
      ...(quote.expires_at && {
        expiresAt: new Date(quote.expires_at * 1000).toISOString(),
      }),
      estimatedOutput: quote.estimated_output_amount,
    };
  }

  /** The card the user approves, the same for any bridge. */
  async checkout(userId: string, plan: BridgePlan) {
    const quote = await this.quote(userId, plan);
    const { address } = await this.source(userId, plan.from);
    return {
      app: 'privy_bridge',
      walletApp: 'wallet',
      from: cardNetwork(plan.from),
      to: cardNetwork(plan.to),
      wallet: address,
      recipient: plan.recipient,
      send: { symbol: plan.asset, amount: plan.amount },
      receive: { symbol: plan.asset, amount: quote.estimatedOutput },
      fees: quote.fees,
    };
  }

  /** Makes the bridge: Privy's transfer action, followed until it settles or a while passes. */
  async bridge(userId: string, plan: BridgePlan) {
    const { privy, walletId } = await this.source(userId, plan.from);
    const action = await this.wallets.call(() =>
      privy.wallets().transfer(walletId, transferBody(plan)),
    );
    const { status, hash } = await this.wallets.followAction(
      privy,
      walletId,
      action,
    );
    if (status === 'rejected')
      throw new IntegrationApiError(
        422,
        'Privy turned the bridge down. If this wallet was connected before bridging, the user can press Sync wallets in Apps → Wallet so its policy allows it, then try again. Nothing was sent.',
      );
    if (status === 'failed')
      throw new IntegrationApiError(
        422,
        `The bridge from ${nameOf(plan.from)} to ${nameOf(plan.to)} failed.`,
      );
    return {
      from: nameOf(plan.from),
      to: nameOf(plan.to),
      asset: plan.asset,
      amount: plan.amount,
      recipient: plan.recipient,
      transaction: hash,
      ...(hash && { link: `${explorerOf(plan.from)}/tx/${hash}` }),
      note:
        status === 'succeeded'
          ? `Arrived on ${nameOf(plan.to)}.`
          : `On its way to ${nameOf(plan.to)}: it usually arrives within a minute.`,
    };
  }

  /** The wallet it leaves from: the Solana one, or the EVM one. */
  private async source(userId: string, chain: BridgeChain) {
    const { privy, evm, solana } = await this.wallets.account(userId);
    const wallet = chain === 'solana' ? solana : evm;
    return { privy, walletId: wallet.id, address: wallet.address };
  }
}

/** Privy's transfer request for a bridge (and its quote). */
function transferBody(plan: BridgePlan) {
  const asset = plan.asset.toLowerCase();
  return {
    amount: plan.amount,
    source: { asset, chain: plan.from },
    destination: { address: plan.recipient, chain: plan.to, asset },
  };
}

function nameOf(chain: BridgeChain): string {
  return chain === 'solana' ? SOLANA.name : walletNetworkNamed(chain)!.name;
}

function explorerOf(chain: BridgeChain): string {
  return chain === 'solana'
    ? SOLANA.explorer
    : WALLET_NETWORKS.find((n) => n.key === chain)!.explorer;
}
