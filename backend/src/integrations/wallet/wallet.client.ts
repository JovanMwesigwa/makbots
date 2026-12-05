import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { APIError, PrivyClient } from '@privy-io/node';
export { fromUnits, parseUnits, toUnits } from '../amounts.js';
import { fromUnits } from '../amounts.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotConnectedError } from '../connections/connections.service.js';
import { toUnits } from '../amounts.js';
import { IntegrationApiError } from '../integration-tools.js';
import { privyConfigured, walletNetwork } from './wallet-network.js';

export const ASSETS = ['ETH', 'USDC'] as const;
export type Asset = (typeof ASSETS)[number];
const DECIMALS: Record<Asset, number> = { ETH: 18, USDC: 6 };

/** A payment out of the wallet, as the agent asked for it and the user approves it. */
export type Payment = {
  asset: Asset;
  /** In the asset, as people write it: "0.01", "5". */
  amount: string;
  to: string;
};

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

/**
 * The user's wallet: one Ethereum wallet at Privy, made by this server and
 * signed for with its app secret (no one else holds a key), shared by the
 * agents the user lets use it. Its Privy policy only lets it send on the
 * network it was made for (wallet-network.ts). Configured by PRIVY_APP_ID
 * and PRIVY_APP_SECRET; without them it's not offered.
 */
@Injectable()
export class Wallets {
  private client?: PrivyClient;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * The user's wallet, made the first time; connecting again after
   * disconnecting brings back the same one (Privy finds it by the user's
   * id), with what's in it.
   */
  async open(userId: string): Promise<{ address: string }> {
    const network = walletNetwork();
    const wallet = await this.call(async () => {
      const externalId = `user-${userId}`;
      for await (const found of this.privy()
        .wallets()
        .list({ external_id: externalId, chain_type: 'ethereum' }))
        return found;
      const policy = await this.privy()
        .policies()
        .create({
          version: '1.0',
          name: `makbots: ${network.name} only`,
          chain_type: 'ethereum',
          rules: [
            {
              name: `Send only on ${network.name}`,
              method: 'eth_sendTransaction',
              action: 'ALLOW',
              conditions: [
                {
                  field_source: 'ethereum_transaction',
                  field: 'chain_id',
                  operator: 'eq',
                  value: String(network.chainId),
                },
              ],
            },
          ],
        });
      return this.privy()
        .wallets()
        .create({
          chain_type: 'ethereum',
          external_id: externalId,
          display_name: 'makbots wallet',
          policy_ids: [policy.id],
          // Two clicks on "Connect" make one wallet.
          idempotency_key: `wallet-${userId}`,
        });
    });
    const data = {
      accountEmail: wallet.address,
      scopes: [],
      externalId: wallet.id,
      encryptedRefreshToken: null,
      encryptedAccessToken: null,
      accessTokenExpiresAt: null,
    };
    await this.prisma.connection.upsert({
      where: { userId_provider: { userId, provider: 'privy' } },
      create: { userId, provider: 'privy', ...data },
      update: data,
    });
    return { address: wallet.address };
  }

  /** Its address and what's in it, on the wallets' network. */
  async balances(userId: string) {
    const { id, address } = await this.walletOf(userId);
    const network = walletNetwork();
    const found = await this.call(() =>
      this.privy()
        .wallets()
        .balance.get(id, { asset: ['eth', 'usdc'], chain: network.key }),
    );
    const balances = Object.fromEntries(
      ASSETS.map((asset) => {
        const row = found.balances.find((b) => b.asset === asset.toLowerCase());
        return [
          asset,
          row ? fromUnits(BigInt(row.raw_value), row.raw_value_decimals) : '0',
        ];
      }),
    ) as Record<Asset, string>;
    return { address, network: network.name, balances };
  }

  /** Sends it, once approved: answers the transaction and where to see it. */
  async send(userId: string, payment: Payment) {
    const { id } = await this.walletOf(userId);
    const network = walletNetwork();
    const units = toUnits(payment.amount, DECIMALS[payment.asset]);
    const transaction =
      payment.asset === 'ETH'
        ? { to: payment.to, value: `0x${units.toString(16)}` }
        : { to: network.usdc, data: transferData(payment.to, units) };
    const sent = await this.call(() =>
      this.privy()
        .wallets()
        .ethereum()
        .sendTransaction(id, {
          caip2: `eip155:${network.chainId}`,
          params: {
            transaction: { ...transaction, chain_id: network.chainId },
          },
        }),
    );
    return {
      ...payment,
      network: network.name,
      transaction: sent.hash,
      link: `${network.explorer}/tx/${sent.hash}`,
    };
  }

  private async walletOf(userId: string) {
    const row = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider: 'privy' } },
      select: { externalId: true, accountEmail: true },
    });
    if (!row?.externalId) throw new NotConnectedError('privy');
    return { id: row.externalId, address: row.accountEmail };
  }

  private privy(): PrivyClient {
    if (!privyConfigured())
      throw new ServiceUnavailableException(
        "Wallets aren't set up on this server yet.",
      );
    return (this.client ??= new PrivyClient({
      appId: process.env.PRIVY_APP_ID!,
      appSecret: process.env.PRIVY_APP_SECRET!,
      // Looked up on each call (tests stand in for Privy there).
      fetch: (input, init) => globalThis.fetch(input, init),
      timeout: 20_000,
    }));
  }

  /** Privy's refusals (a policy, too little to pay the fee) go to the agent to explain. */
  private async call<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (error instanceof APIError && error.status && error.status < 500)
        throw new IntegrationApiError(
          error.status,
          `The wallet couldn't do that: ${errorText(error)}`,
        );
      throw error;
    }
  }
}

/** An ERC-20 transfer(to, amount) call. */
function transferData(to: string, units: bigint): string {
  return `0xa9059cbb${to.slice(2).toLowerCase().padStart(64, '0')}${units.toString(16).padStart(64, '0')}`;
}

export const isAddress = (to: string) => ADDRESS.test(to);

function errorText(error: APIError): string {
  const body = error.error as
    { error?: unknown; message?: unknown } | undefined;
  const text = body?.error ?? body?.message;
  return typeof text === 'string' ? text : 'Privy refused the request.';
}
