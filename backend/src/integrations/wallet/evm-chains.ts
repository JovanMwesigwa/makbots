import { Injectable } from '@nestjs/common';
import {
  createPublicClient,
  erc20Abi,
  http,
  type Address,
  type Chain,
  type Hex,
  type PublicClient,
} from 'viem';
import {
  arbitrum,
  base,
  baseSepolia,
  mainnet,
  optimism,
  polygon,
} from 'viem/chains';
import type { Token } from '../altana/altana-network.js';
import { ToolInputError } from '../integration-tools.js';
import type { WalletNetwork } from './wallet-network.js';

const VIEM_CHAINS: Record<WalletNetwork['key'], Chain> = {
  ethereum: mainnet,
  base,
  arbitrum,
  optimism,
  polygon,
  base_sepolia: baseSepolia,
};

/** The network's coin, as viem's asset changes name it. */
export const NATIVE_TOKEN = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';

/** How long a transaction is waited for, between the steps of one action (an approval, then its use). */
const RECEIPT_TIMEOUT_MS = 90_000;

/**
 * Reading the Privy wallet's EVM networks through public nodes: what a
 * wallet holds of any token, a token's details, calls run without sending
 * them, and waiting for a transaction. Signing and sending is Privy's
 * (Wallets); this never signs.
 */
@Injectable()
export class EvmChains {
  /** What a wallet holds of these tokens (by lowercase address), and of the network's coin. */
  async balances(
    network: WalletNetwork,
    wallet: Address,
    tokens: readonly Token[],
  ): Promise<{ native: bigint; tokens: Record<string, bigint> }> {
    const client = this.client(network);
    const [native, ...held] = await Promise.all([
      client.getBalance({ address: wallet }),
      ...tokens.map((t) =>
        client.readContract({
          address: t.address,
          abi: erc20Abi,
          functionName: 'balanceOf',
          args: [wallet],
        }),
      ),
    ]);
    return {
      native,
      tokens: Object.fromEntries(
        tokens.map((t, i) => [t.address.toLowerCase(), held[i]]),
      ),
    };
  }

  /** A token's symbol and decimals, read from its contract: refused if it isn't one. */
  async tokenInfo(network: WalletNetwork, address: Address): Promise<Token> {
    const client = this.client(network);
    try {
      const [symbol, decimals] = await Promise.all([
        client.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
        client.readContract({
          address,
          abi: erc20Abi,
          functionName: 'decimals',
        }),
      ]);
      return { symbol: symbol.slice(0, 20), address, decimals };
    } catch {
      throw new ToolInputError(
        `There's no token at that address on ${network.name}.`,
      );
    }
  }

  /**
   * Runs calls as the wallet, one after another, without sending them
   * (eth_simulateV1): whether each would go through, and how much of each
   * token it would gain or lose (by lowercase address; the coin is
   * NATIVE_TOKEN). Nothing is signed.
   */
  async simulate(
    network: WalletNetwork,
    wallet: Address,
    calls: { to: Address; data: Hex }[],
  ): Promise<{ ok: boolean; changes: Record<string, bigint> }> {
    const result = await this.client(network).simulateCalls({
      account: wallet,
      calls,
      traceAssetChanges: true,
    });
    return {
      ok: result.results.every((r) => r.status === 'success'),
      changes: Object.fromEntries(
        result.assetChanges.map((a) => [
          a.token.address.toLowerCase(),
          a.value.diff,
        ]),
      ),
    };
  }

  /** Waits for a transaction to be in a block: whether it went through. */
  async confirmed(network: WalletNetwork, hash: Hex): Promise<boolean> {
    const receipt = await this.client(network).waitForTransactionReceipt({
      hash,
      timeout: RECEIPT_TIMEOUT_MS,
    });
    return receipt.status === 'success';
  }

  /** How much of a token a contract may take from the wallet (its ERC-20 allowance). */
  allowance(
    network: WalletNetwork,
    token: Address,
    owner: Address,
    spender: Address,
  ): Promise<bigint> {
    return this.client(network).readContract({
      address: token,
      abi: erc20Abi,
      functionName: 'allowance',
      args: [owner, spender],
    });
  }

  /** A contract's view function, read: for a dapp's own checks (shares held, approvals). */
  read(
    network: WalletNetwork,
    call: Parameters<PublicClient['readContract']>[0],
  ): Promise<unknown> {
    return this.client(network).readContract(call);
  }

  /** The network's gas price now, in wei. */
  gasPrice(network: WalletNetwork): Promise<bigint> {
    return this.client(network).getGasPrice();
  }

  private client(network: WalletNetwork) {
    return evmClient(network);
  }
}

/** A public node's client for one of the wallet's networks: reading only. */
export function evmClient(network: WalletNetwork): PublicClient {
  return createPublicClient({
    chain: VIEM_CHAINS[network.key],
    transport: http(network.rpc),
  }) as PublicClient;
}
