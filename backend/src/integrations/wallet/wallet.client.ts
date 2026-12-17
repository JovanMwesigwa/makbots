import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { APIError, PrivyClient } from '@privy-io/node';
import type { Wallets as PrivyWallets } from '@privy-io/node/resources';
export { fromUnits, parseUnits, toUnits } from '../amounts.js';
import { fromUnits, toUnits } from '../amounts.js';
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotConnectedError } from '../connections/connections.service.js';
import { IntegrationApiError } from '../integration-tools.js';
import { COW_CHAIN_IDS, COW_SETTLEMENT } from '../cow/cow-network.js';
import { HYPERLIQUID_SIGNING } from '../hyperliquid/hyperliquid-network.js';
import { LIMITLESS_ON } from '../predictions/prediction-permissions.js';
import {
  LIMITLESS_CHAIN_ID,
  LIMITLESS_EXCHANGES,
  LIMITLESS_SIGN_IN,
} from '../limitless/limitless-contracts.js';
import {
  CLOB_AUTH,
  POLYMARKET_CHAIN_ID,
  POLYMARKET_EXCHANGES,
} from '../polymarket/polymarket-network.js';
import {
  cardNetwork,
  type DepositNetworkKey,
  SOLANA,
  SOLANA_USDC,
  TEST_FUNDS,
  WALLET_NETWORKS,
  type WalletNetwork,
  type WalletNetworkKey,
  walletNetworkNamed,
} from './wallet-network.js';

/** A payment out of the wallet, as the agent asked for it and the user approves it. */
export type Payment = {
  /** Where: a network's key (wallet-network.ts), or "solana". */
  network: WalletNetworkKey;
  /** The network's coin (ETH, POL, SOL) or USDC. */
  asset: string;
  /** In the asset, as people write it: "0.01", "5". */
  amount: string;
  to: string;
};

/** What's in the wallet on one network, by asset ("ETH", "USDC"). */
export type NetworkBalances = {
  network: WalletNetworkKey;
  name: string;
  balances: Record<string, string>;
  testnet?: boolean;
};

/** The non-EVM chains each user gets a wallet on, alongside the EVM one. */
const OTHER_CHAINS = ['solana', 'sui', 'tron'] as const;
type OtherChain = (typeof OTHER_CHAINS)[number];
type ChainWallet = { id: string; address: string };

/** The user's Privy app, as kept on their connection (`settings`), and their non-EVM wallets in it. */
type PrivySettings = {
  appId: string;
  secretHint: string;
  /** The version of makbots' policy on its wallet (POLICY_VERSION when current). */
  policyVersion?: number;
} & Partial<Record<OtherChain, ChainWallet>>;

/** The Privy dashboard page where fee sponsorship is turned on. */
export const PRIVY_FEE_SETTINGS =
  'https://dashboard.privy.io/apps?page=fee-sponsorship';

/**
 * Privy's fee sponsorship, as a send asks for it: the user's Privy app pays
 * ("Sponsor gas fees"), or, when the app is set for wallets to pay in
 * tokens, the wallet pays in USDC ("Custom gas payment tokens"). Which one is
 * on is set in the Privy dashboard, which Privy's API can't read: a send
 * finds out (Wallets.send).
 */
const APP_PAYS = { sponsor: true } as const;
const USDC_PAYS = {
  sponsor: true,
  sponsor_options: { asset: 'usdc' },
} as const;

/**
 * makbots' policy on the EVM wallet (policyIn), versioned: bump it when its
 * rules change, and connections on an older one get it brought up to date
 * on their own (the wallet page, a bridge), once. 2: Privy Bridge's rule.
 * 3: signing CoW Protocol orders. 4: those as a rule per network (Privy
 * takes only `eq` on the signing domain's chainId). 5: Hyperliquid's
 * account actions (approving makbots' trading key, withdrawals).
 */
const POLICY_VERSION = 6;

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
export const USDC_DECIMALS = 6;
const NATIVE_DECIMALS = 18;

/** The decimals of an asset on a network: its coin, or USDC. */
export function decimalsOf(network: WalletNetwork, asset: string): number {
  return asset === network.native.symbol ? NATIVE_DECIMALS : USDC_DECIMALS;
}

/**
 * The user's wallet, in **their own** Privy app: they bring its app ID and
 * secret (bring your own keys), kept encrypted on their connection (the
 * secret in `encryptedAccessToken`, the app ID in `settings`). makbots holds
 * no wallets of its own. Four wallets per user, shared by the agents the user
 * lets use them: an Ethereum one (the same address on every network in
 * wallet-network.ts; its Privy policy lets it send only on those, a guard
 * against agents' mistakes, not against makbots, which holds the secret)
 * and one each on Solana, Sui and Tron, made alongside it (or the first
 * time they're needed, for wallets connected before them). Sending works on
 * the EVM networks and Solana; Sui and Tron only hold an address so far.
 * Every payment out waits for the user's approval in the chat.
 */
@Injectable()
export class Wallets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
  ) {}

  /**
   * Connects the user's Privy app: checks the keys work, then finds their
   * wallet in it (connecting again, or after disconnecting, brings back the
   * same one, with what's in it) or makes it, with its policy.
   */
  async connect(userId: string, appId: string, appSecret: string) {
    const privy = client(appId, appSecret);
    const externalId = `makbots-${userId}`;
    const depositWallet = await this.polymarketWalletOf(userId);
    const wallet = await this.keysCall(async () => {
      for await (const found of privy
        .wallets()
        .list({ external_id: externalId, chain_type: 'ethereum' })) {
        await privy.wallets().update(found.id, {
          policy_ids: [(await policyIn(privy, depositWallet)).id],
        });
        return found;
      }
      return privy.wallets().create({
        chain_type: 'ethereum',
        external_id: externalId,
        display_name: 'makbots',
        policy_ids: [(await policyIn(privy, depositWallet)).id],
        // Two clicks on "Connect" make one wallet.
        idempotency_key: `makbots-wallet-${userId}`,
      });
    });
    const others = await this.keysCall(() =>
      Promise.all(OTHER_CHAINS.map((chain) => walletIn(privy, userId, chain))),
    );
    const settings: PrivySettings = {
      appId,
      secretHint: appSecret.slice(-4),
      policyVersion: POLICY_VERSION,
      ...Object.fromEntries(OTHER_CHAINS.map((chain, i) => [chain, others[i]])),
    };
    const data = {
      accountEmail: wallet.address,
      scopes: [],
      externalId: wallet.id,
      settings,
      encryptedAccessToken: this.secrets.encrypt(appSecret),
      encryptedRefreshToken: null,
      accessTokenExpiresAt: null,
    };
    await this.prisma.connection.upsert({
      where: { userId_provider: { userId, provider: 'privy' } },
      create: { userId, provider: 'privy', ...data },
      update: data,
    });
    return this.view(userId);
  }

  /** The connected wallet, as the Apps page shows it (never the secret). */
  async view(userId: string) {
    const row = await this.row(userId).catch((error: unknown) => {
      if (error instanceof NotConnectedError)
        throw new NotFoundException('No Privy wallet is connected.');
      throw error;
    });
    // One connected before a chain was added gets its wallet there now
    // (found again if it exists); if Privy can't be reached, it's shown as is.
    const settings: PrivySettings = {
      ...(row.settings as PrivySettings),
      ...(await this.othersOf(userId).catch(() => ({}))),
    };
    // …and its policy, if it's older than makbots' (in turn: both save settings).
    await this.policyCurrent(userId).catch(() => undefined);
    return {
      address: row.accountEmail,
      solanaAddress: settings.solana?.address ?? null,
      suiAddress: settings.sui?.address ?? null,
      tronAddress: settings.tron?.address ?? null,
      appId: settings.appId,
      secretHint: settings.secretHint,
      networks: [
        ...WALLET_NETWORKS.map((n) => ({
          key: n.key,
          name: n.name,
          testnet: !!n.testnet,
        })),
        { key: SOLANA.key, name: SOLANA.name, testnet: false },
      ],
    };
  }

  /**
   * Makes the wallets the user doesn't have yet in their Privy app (a chain
   * added since they connected), finding any that exist: the Apps page's
   * Sync. Privy's refusals come back for the user to fix.
   */
  async sync(userId: string) {
    const row = await this.row(userId);
    const before = row.settings as PrivySettings;
    await this.othersOf(userId, (run) => this.keysCall(run));
    // Its policy applied again too, current or not.
    await this.applyPolicy(userId, (run) => this.keysCall(run));
    const made = OTHER_CHAINS.filter((chain) => !before[chain]).map(
      (chain) => CHAIN_NAMES[chain],
    );
    return { ...(await this.view(userId)), made };
  }

  /**
   * The deposit card for the chat: the address to send to on a network
   * (each chain type has its own), or the EVM address and its networks
   * when none is named; the token's contract when it's USDC.
   */
  async deposit(
    userId: string,
    { network, token }: { network?: DepositNetworkKey; token?: string },
  ) {
    const row = await this.row(userId);
    const others = await this.othersOf(userId);
    const evm = network ? walletNetworkNamed(network) : undefined;
    const address =
      !network || evm
        ? row.accountEmail
        : others[network as OtherChain].address;
    const symbol = token?.trim().toUpperCase();
    const usdc =
      symbol === 'USDC'
        ? evm
          ? evm.usdc
          : network === SOLANA.key
            ? SOLANA_USDC
            : undefined
        : undefined;
    return {
      shown:
        "The deposit card is in the chat now: the wallet's address as a QR code, to copy or scan. Don't repeat the address.",
      walletApp: 'wallet',
      address,
      ...(network
        ? { chain: cardNetwork(network) }
        : { networks: WALLET_NETWORKS.map((n) => cardNetwork(n.key)) }),
      ...(symbol && { token: { symbol, ...(usdc && { address: usdc }) } }),
      ...(evm?.testnet && { testFunds: TEST_FUNDS }),
    };
  }

  /** Its addresses (EVM, Solana, Sui, Tron) and what's in it on each network it can send on. */
  async balances(userId: string): Promise<{
    address: string;
    solanaAddress: string;
    suiAddress: string;
    tronAddress: string;
    networks: NetworkBalances[];
  }> {
    const { privy, id, address } = await this.walletOf(userId);
    const { solana, sui, tron } = await this.othersOf(userId);
    const evm = await Promise.all(
      WALLET_NETWORKS.map(async (network) => {
        const found = await this.call(() =>
          balancesOn(privy, id, network.key, [network.native.asset, 'usdc']),
        );
        const amount = (asset: string, decimals: number) => {
          const row = found.balances.find((b) => b.asset === asset);
          return row
            ? fromUnits(BigInt(row.raw_value), row.raw_value_decimals)
            : fromUnits(0n, decimals);
        };
        return {
          network: network.key,
          name: network.name,
          balances: {
            [network.native.symbol]: amount(
              network.native.asset,
              NATIVE_DECIMALS,
            ),
            USDC: amount('usdc', USDC_DECIMALS),
          },
          ...(network.testnet && { testnet: true }),
        };
      }),
    );
    const onSolana = await this.call(() =>
      balancesOn(privy, solana.id, SOLANA.key, [SOLANA.native.asset, 'usdc']),
    );
    const sol = (asset: string, decimals: number) => {
      const row = onSolana.balances.find((b) => b.asset === asset);
      return row
        ? fromUnits(BigInt(row.raw_value), row.raw_value_decimals)
        : fromUnits(0n, decimals);
    };
    return {
      address,
      solanaAddress: solana.address,
      suiAddress: sui.address,
      tronAddress: tron.address,
      networks: [
        ...evm,
        {
          network: SOLANA.key,
          name: SOLANA.name,
          balances: {
            SOL: sol(SOLANA.native.asset, SOLANA.native.decimals),
            USDC: sol('usdc', USDC_DECIMALS),
          },
        },
      ],
    };
  }

  /** Sends it, once approved: answers the transaction and where to see it. */
  async send(userId: string, payment: Payment) {
    if (payment.network === SOLANA.key)
      return this.sendOnSolana(userId, payment);
    const network = WALLET_NETWORKS.find((n) => n.key === payment.network);
    if (!network) throw new Error(`No network "${payment.network}".`);
    const units = toUnits(payment.amount, decimalsOf(network, payment.asset));
    const hash = await this.sendCall(
      userId,
      network,
      payment.asset === network.native.symbol
        ? { to: payment.to, value: units }
        : { to: network.usdc, data: transferData(payment.to, units) },
    );
    return {
      ...payment,
      network: network.name,
      transaction: hash,
      ...(hash
        ? { link: `${network.explorer}/tx/${hash}` }
        : {
            note: `Sent to ${network.name}; its transaction will show in the wallet shortly.`,
          }),
    };
  }

  /**
   * Sends one transaction from the EVM wallet on a network: its hash, or
   * null when Privy hasn't sent it yet after `waits` checks (sponsored, it
   * answers first and sends a moment later). With too little of the coin
   * for the fee, Privy's fee sponsorship, if the user turned it on in their
   * Privy app: app-paid first; an app set for wallets to pay in tokens asks
   * which, and the wallet pays in USDC. Refusals send nothing, so trying
   * again is safe.
   */
  async sendCall(
    userId: string,
    network: WalletNetwork,
    call: { to: string; data?: string; value?: bigint },
    waits = ACTION_WAITS,
  ): Promise<`0x${string}` | null> {
    const { privy, id } = await this.walletOf(userId);
    const transaction = {
      to: call.to,
      ...(call.data && { data: call.data }),
      ...(call.value && { value: `0x${call.value.toString(16)}` }),
      chain_id: network.chainId,
    };
    const rpc = (fee: object) =>
      privy
        .wallets()
        .ethereum()
        .sendTransaction(id, {
          caip2: `eip155:${network.chainId}`,
          params: { transaction },
          ...fee,
        });
    const sent = await this.call(
      async () => {
        try {
          return await rpc({});
        } catch (error) {
          if (network.testnet || !refused(error, /insufficient funds/i))
            throw error;
          try {
            return await rpc(APP_PAYS);
          } catch (again) {
            if (!refused(again, /sponsor_options|user[- ]pays|payment token/i))
              throw again;
            return await rpc(USDC_PAYS);
          }
        }
      },
      (text) => feeRefusal(text, network),
    );
    const hash =
      sent.hash ||
      (sent.transaction_id
        ? await this.hashOf(privy, sent.transaction_id, waits)
        : null);
    return (hash as `0x${string}` | null) || null;
  }

  /** A sponsored transaction's hash, once Privy has sent it (waited for up to about 15 seconds). */
  private async hashOf(
    privy: PrivyClient,
    transactionId: string,
    waits = ACTION_WAITS,
  ) {
    for (let i = 0; i < waits; i++) {
      await new Promise((r) => setTimeout(r, ACTION_WAIT_MS));
      const found = await privy
        .transactions()
        .get(transactionId)
        .catch(() => undefined);
      if (found?.transaction_hash) return found.transaction_hash;
      if (
        found &&
        ['failed', 'execution_reverted', 'provider_error'].includes(
          found.status,
        )
      )
        throw new IntegrationApiError(
          422,
          `The wallet's transaction failed (${found.status}).`,
        );
    }
    return null;
  }

  /**
   * On Solana, with Privy's transfer action: it answers at once, still
   * pending, so its transaction is waited for a little (it's sent either
   * way; the link follows once Solana has it).
   */
  /**
   * For apps that run on the Privy wallet (Privy Bridge): a client for the
   * user's Privy app, and their EVM and Solana wallets in it.
   */
  async account(userId: string) {
    const { solana } = await this.othersOf(userId);
    // A bridge needs the policy's transfer rule: an older connection gets it now.
    await this.policyCurrent(userId);
    const { privy, id, address } = await this.walletOf(userId);
    return { privy, evm: { id, address }, solana };
  }

  /**
   * A Privy REST call the SDK has no method for yet (a transfer quote),
   * with the user's keys; Privy's refusals as the SDK's would be.
   */
  async post<T>(userId: string, path: string, body: object): Promise<T> {
    const row = await this.row(userId);
    const { appId } = row.settings as PrivySettings;
    const secret = this.secrets.decrypt(row.encryptedAccessToken!);
    const response = await globalThis.fetch(`https://api.privy.io${path}`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${appId}:${secret}`).toString('base64')}`,
        'privy-app-id': appId,
        'content-type': 'application/json',
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const json = (await response.json().catch(() => ({}))) as {
      error?: unknown;
      message?: unknown;
    };
    if (response.ok) return json as T;
    if (response.status === 401 || response.status === 403)
      throw new IntegrationApiError(
        response.status,
        "Privy no longer accepts the wallet's keys (the app secret may have been changed). The user can enter them again in Apps → Wallet.",
      );
    if (response.status < 500)
      throw new IntegrationApiError(
        response.status,
        `The wallet couldn't do that: ${typeof json.error === 'string' ? json.error : typeof json.message === 'string' ? json.message : response.statusText}`,
      );
    throw new Error(`Privy answered ${response.status}.`);
  }

  /**
   * Follows a Privy wallet action (a transfer, a bridge) until it settles
   * or ACTION_WAITS run out: its status, and its first transaction's hash.
   */
  async followAction(
    privy: PrivyClient,
    walletId: string,
    action: { id: string; status: string },
  ): Promise<{ status: string; hash: string | null }> {
    let status = action.status;
    let hash: string | null = null;
    for (let i = 0; i < ACTION_WAITS && !hash && status === 'pending'; i++) {
      await new Promise((r) => setTimeout(r, ACTION_WAIT_MS));
      const now = await this.call(() =>
        privy
          .wallets()
          .actions.get(action.id, { wallet_id: walletId, include: 'steps' }),
      );
      status = now.status;
      hash =
        (now.steps ?? [])
          .map((step) =>
            'transaction_hash' in step ? step.transaction_hash : null,
          )
          .find(Boolean) ?? null;
    }
    return { status, hash };
  }

  private async sendOnSolana(userId: string, payment: Payment) {
    const { privy } = await this.walletOf(userId);
    const solana = await this.solanaOf(userId);
    const action = await this.call(() =>
      privy.wallets().transfer(solana.id, {
        source: { asset: payment.asset.toLowerCase(), chain: SOLANA.key },
        amount: payment.amount,
        destination: { address: payment.to },
      }),
    );
    const { status, hash } = await this.followAction(privy, solana.id, action);
    if (status === 'failed' || status === 'rejected')
      throw new IntegrationApiError(
        422,
        `The wallet couldn't send it on Solana (${status}).`,
      );
    return {
      ...payment,
      network: SOLANA.name,
      transaction: hash,
      ...(hash && { link: `${SOLANA.explorer}/tx/${hash}` }),
      ...(!hash && {
        note: 'Sent to Solana; its transaction will show in the wallet shortly.',
      }),
    };
  }

  /**
   * The user's non-EVM wallets in their Privy app: made with the
   * connection, or now, for one connected before them (found again if they
   * exist), and kept.
   */
  private async othersOf(
    userId: string,
    call: <T>(run: () => Promise<T>) => Promise<T> = (run) => this.call(run),
  ): Promise<Record<OtherChain, ChainWallet>> {
    const row = await this.row(userId);
    const settings = row.settings as PrivySettings;
    const missing = OTHER_CHAINS.filter((chain) => !settings[chain]);
    if (!missing.length) return settings as Record<OtherChain, ChainWallet>;
    const privy = client(
      settings.appId,
      this.secrets.decrypt(row.encryptedAccessToken!),
    );
    const made = await call(() =>
      Promise.all(missing.map((chain) => walletIn(privy, userId, chain))),
    );
    const all = {
      ...settings,
      ...Object.fromEntries(missing.map((chain, i) => [chain, made[i]])),
    };
    await this.prisma.connection.update({
      where: { id: row.id },
      data: { settings: all },
    });
    return all as Record<OtherChain, ChainWallet>;
  }

  private async solanaOf(userId: string): Promise<ChainWallet> {
    return (await this.othersOf(userId)).solana;
  }

  /** For apps on Solana (Jupiter): the user's Solana wallet in their Privy app, made if it's missing. */
  async solanaWallet(userId: string): Promise<ChainWallet> {
    return this.solanaOf(userId);
  }

  /**
   * Signs a Solana transaction (base64) with the user's Solana wallet, without
   * sending it: the app that built it sends it (Jupiter's /execute). Other
   * signatures it needs (a market maker's) are left for them.
   */
  async signSolana(userId: string, transaction: string): Promise<string> {
    const { privy } = await this.walletOf(userId);
    const solana = await this.solanaOf(userId);
    const signed = await this.call(() =>
      privy.wallets().solana().signTransaction(solana.id, { transaction }),
    );
    return signed.signed_transaction;
  }

  /**
   * Signs EIP-712 typed data with the user's EVM wallet (a CoW order or
   * its cancellation, a Hyperliquid account action), without sending
   * anything. The wallet's policy lets it sign only for CoW's settlement
   * contract on CoW's networks and Hyperliquid's account actions: Privy
   * refuses anything else.
   */
  async signTypedData(
    userId: string,
    typed: {
      domain: Record<string, unknown>;
      types: Record<string, readonly { name: string; type: string }[]>;
      primaryType: string;
      message: Record<string, unknown>;
    },
  ): Promise<`0x${string}`> {
    await this.policyCurrent(userId);
    const { privy, id } = await this.walletOf(userId);
    const signed = await this.call(() =>
      privy
        .wallets()
        .ethereum()
        .signTypedData(id, {
          params: {
            typed_data: {
              domain: typed.domain,
              types: typed.types as Record<
                string,
                { name: string; type: string }[]
              >,
              primary_type: typed.primaryType,
              message: typed.message,
            },
          },
        }),
    );
    return signed.signature as `0x${string}`;
  }

  /**
   * Signs a message (personal_sign) as the user's EVM wallet: the policy
   * lets it sign only Limitless's sign-in message.
   */
  async signMessage(userId: string, message: string): Promise<`0x${string}`> {
    await this.policyCurrent(userId);
    const { privy, id } = await this.walletOf(userId);
    const signed = await this.call(() =>
      privy.wallets().ethereum().signMessage(id, { message }),
    );
    return signed.signature as `0x${string}`;
  }

  /**
   * Puts the policy on the wallet again, now: after the user's Polymarket
   * Deposit Wallet is made, so the wallet may sign its batches.
   */
  async refreshPolicy(userId: string) {
    await this.applyPolicy(userId);
  }

  /** The user's Polymarket Deposit Wallet, if they have one: its batches are signed by this wallet. */
  private async polymarketWalletOf(userId: string) {
    const account = await this.prisma.polymarketAccount.findUnique({
      where: { userId },
      select: { depositWallet: true },
    });
    return account?.depositWallet ?? undefined;
  }

  /** Brings the wallet's policy up to date if it's older than makbots' (POLICY_VERSION). */
  private async policyCurrent(userId: string) {
    const { policyVersion } = (await this.row(userId))
      .settings as PrivySettings;
    if (policyVersion === POLICY_VERSION) return;
    await this.applyPolicy(userId);
  }

  /** Puts makbots' policy (as it is now) on the user's EVM wallet, and notes its version. */
  private async applyPolicy(
    userId: string,
    call: <T>(run: () => Promise<T>) => Promise<T> = (run) => this.call(run),
  ) {
    const { privy, id } = await this.walletOf(userId);
    const depositWallet = await this.polymarketWalletOf(userId);
    await call(async () =>
      privy.wallets().update(id, {
        policy_ids: [(await policyIn(privy, depositWallet)).id],
      }),
    );
    // Read again: what else is in settings may have changed meanwhile.
    const row = await this.row(userId);
    await this.prisma.connection.update({
      where: { id: row.id },
      data: {
        settings: {
          ...(row.settings as PrivySettings),
          policyVersion: POLICY_VERSION,
        },
      },
    });
  }

  /**
   * The user's own addresses in their Privy app, from what's kept (no call
   * to Privy): where money they move to themselves can land. None when the
   * wallet isn't connected.
   */
  async addresses(
    userId: string,
  ): Promise<{ evm: string; solana?: string; tron?: string } | undefined> {
    const row = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider: 'privy' } },
    });
    if (!row?.externalId || !row.encryptedAccessToken || !row.accountEmail)
      return undefined;
    const settings = row.settings as PrivySettings;
    return {
      evm: row.accountEmail,
      solana: settings.solana?.address,
      tron: settings.tron?.address,
    };
  }

  private async row(userId: string) {
    const row = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider: 'privy' } },
    });
    if (!row?.externalId || !row.encryptedAccessToken)
      throw new NotConnectedError('privy');
    return row;
  }

  /** The user's wallet, and a client for their Privy app. */
  private async walletOf(userId: string) {
    const row = await this.row(userId);
    const { appId } = row.settings as PrivySettings;
    return {
      privy: client(appId, this.secrets.decrypt(row.encryptedAccessToken!)),
      id: row.externalId!,
      address: row.accountEmail,
    };
  }

  /** Connecting: keys Privy turns down are the user's to fix. */
  private async keysCall<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (
        error instanceof APIError &&
        (error.status === 401 || error.status === 403)
      )
        throw new BadRequestException(
          "Privy didn't accept that app ID and secret. Check both in your Privy dashboard.",
        );
      if (error instanceof APIError && error.status && error.status < 500)
        throw new BadRequestException(`Privy refused it: ${errorText(error)}`);
      throw error;
    }
  }

  /** Privy's refusals (a policy, too little to pay the fee, keys revoked) go to the agent to explain. */
  async call<T>(
    run: () => Promise<T>,
    /** A clearer message for a refusal, when there is one (a send's fees). */
    explain?: (text: string) => string | undefined,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (
        error instanceof APIError &&
        (error.status === 401 || error.status === 403)
      )
        throw new IntegrationApiError(
          error.status,
          "Privy no longer accepts the wallet's keys (the app secret may have been changed). The user can enter them again in Apps → Wallet.",
        );
      if (error instanceof APIError && error.status && error.status < 500) {
        const text = errorText(error);
        throw new IntegrationApiError(
          error.status,
          explain?.(text) ?? `The wallet couldn't do that: ${text}`,
        );
      }
      throw error;
    }
  }
}

/**
 * What a wallet holds of some assets on one chain: one call per asset. The
 * SDK sends a list as "eth,usdc", which Privy's API turns down.
 */
async function balancesOn(
  privy: PrivyClient,
  walletId: string,
  chain: string,
  assets: string[],
) {
  const found = await Promise.all(
    assets.map((asset) =>
      privy.wallets().balance.get(walletId, {
        asset: asset as PrivyWallets.WalletAsset,
        chain,
      }),
    ),
  );
  return { balances: found.flatMap((f) => f.balances) };
}

/** A client for one user's Privy app. */
function client(appId: string, appSecret: string): PrivyClient {
  return new PrivyClient({
    appId,
    appSecret,
    // Looked up on each call (tests stand in for Privy there).
    fetch: (input, init) => globalThis.fetch(input, init),
    timeout: 20_000,
  });
}

/** How long a Privy action's transaction is waited for: up to about 15 seconds. */
const ACTION_WAITS = 10;
const ACTION_WAIT_MS = 1_500;

const CHAIN_NAMES: Record<OtherChain, string> = {
  solana: 'Solana',
  sui: 'Sui',
  tron: 'Tron',
};

/** The user's wallet on a non-EVM chain in their Privy app: found again, or made. */
async function walletIn(
  privy: PrivyClient,
  userId: string,
  chain: OtherChain,
): Promise<ChainWallet> {
  const externalId = `makbots-${userId}-${chain}`;
  for await (const found of privy
    .wallets()
    .list({ external_id: externalId, chain_type: chain }))
    return { id: found.id, address: found.address };
  const made = await privy.wallets().create({
    chain_type: chain,
    external_id: externalId,
    display_name: `makbots (${CHAIN_NAMES[chain]})`,
    // Two clicks on "Connect" make one wallet.
    idempotency_key: `makbots-${chain}-${userId}`,
  });
  return { id: made.id, address: made.address };
}

const POLICY_NAME = 'makbots: its networks only';

/** A typed-data rule for one verifying contract on one network, per spelling of the address. */
const typedDataRules = (label: string, contract: string, chainId: number) =>
  [contract, contract.toLowerCase()].map((spelled, i) => ({
    // Privy takes rule names under 50 characters.
    name: `${label}${i ? ' (lowercase)' : ''}`.slice(0, 49),
    method: 'eth_signTypedData_v4' as const,
    action: 'ALLOW' as const,
    conditions: [
      {
        field_source: 'ethereum_typed_data_domain' as const,
        field: 'verifyingContract' as const,
        operator: 'eq' as const,
        value: spelled,
      },
      {
        field_source: 'ethereum_typed_data_domain' as const,
        field: 'chainId' as const,
        operator: 'eq' as const,
        value: String(chainId),
      },
    ],
  }));

/**
 * Polymarket, on Polygon: signing in to its order book (a fixed message),
 * orders to its exchanges, and the user's Deposit Wallet's batches (its
 * gasless setup: the exchanges' allowances, redeeming won shares), once
 * it exists.
 */
function polymarketRules(depositWallet?: string) {
  return [
    {
      name: 'Polymarket sign-in',
      method: 'eth_signTypedData_v4' as const,
      action: 'ALLOW' as const,
      conditions: [
        {
          field_source: 'ethereum_typed_data_domain' as const,
          field: 'chainId' as const,
          operator: 'eq' as const,
          value: String(POLYMARKET_CHAIN_ID),
        },
        {
          field_source: 'ethereum_typed_data_message' as const,
          typed_data: {
            types: CLOB_AUTH.types as unknown as Record<
              string,
              { name: string; type: string }[]
            >,
            primary_type: CLOB_AUTH.primaryType,
          },
          field: 'message',
          operator: 'eq' as const,
          value: CLOB_AUTH.message,
        },
      ],
    },
    ...POLYMARKET_EXCHANGES.flatMap((exchange, i) =>
      typedDataRules(
        `Polymarket orders, exchange ${i + 1}`,
        exchange,
        POLYMARKET_CHAIN_ID,
      ),
    ),
    ...(depositWallet
      ? typedDataRules(
          'Polymarket Deposit Wallet',
          depositWallet,
          POLYMARKET_CHAIN_ID,
        )
      : []),
  ];
}

/**
 * Limitless, on Base: its sign-in message (proving the wallet owns the
 * user's Limitless account, as it's made) and orders to its exchanges.
 */
function limitlessRules() {
  return [
    {
      name: 'Limitless sign-in',
      method: 'personal_sign' as const,
      action: 'ALLOW' as const,
      conditions: [
        {
          field_source: 'message' as const,
          field: 'content' as const,
          operator: 'starts_with' as const,
          value: LIMITLESS_SIGN_IN,
        },
      ],
    },
    ...LIMITLESS_EXCHANGES.flatMap((venue, i) =>
      typedDataRules(
        `Limitless orders, exchange ${i + 1}`,
        venue.exchange,
        LIMITLESS_CHAIN_ID,
      ),
    ),
  ];
}

/**
 * The wallet's policy in the user's app: it may send only on makbots'
 * networks. One per app, kept up to date: found again by its name and its
 * networks updated (connecting again, or new keys), else made.
 */
async function policyIn(privy: PrivyClient, depositWallet?: string) {
  const rules = [
    {
      name: "Send only on makbots' networks",
      method: 'eth_sendTransaction' as const,
      action: 'ALLOW' as const,
      conditions: [
        {
          field_source: 'ethereum_transaction' as const,
          field: 'chain_id' as const,
          operator: 'in' as const,
          value: WALLET_NETWORKS.map((n) => String(n.chainId)),
        },
      ],
    },
    // Privy's transfer action (Privy Bridge) needs a rule of its own.
    {
      name: "Bridge only from makbots' networks",
      method: 'transfer' as const,
      action: 'ALLOW' as const,
      conditions: [
        {
          field_source: 'action_request_body' as const,
          field: 'source.chain',
          operator: 'in' as const,
          value: WALLET_NETWORKS.filter((n) => !n.testnet).map((n) => n.key),
        },
      ],
    },
    // Typed data (EIP-712) only for CoW Protocol's settlement contract, on
    // its networks: orders and their cancellations. Privy takes only `eq` on
    // the domain's chainId (not `in`), so it's a rule per network, and per
    // spelling of the address (in case Privy compares it as written).
    ...COW_CHAIN_IDS.flatMap((chainId) =>
      [COW_SETTLEMENT, COW_SETTLEMENT.toLowerCase()].map((contract, i) => ({
        // Privy takes rule names under 50 characters.
        name: `CoW orders on chain ${chainId}${i ? ' (lowercase)' : ''}`,
        method: 'eth_signTypedData_v4' as const,
        action: 'ALLOW' as const,
        conditions: [
          {
            field_source: 'ethereum_typed_data_domain' as const,
            field: 'verifyingContract' as const,
            operator: 'eq' as const,
            value: contract,
          },
          {
            field_source: 'ethereum_typed_data_domain' as const,
            field: 'chainId' as const,
            operator: 'eq' as const,
            value: String(chainId),
          },
        ],
      })),
    ),
    // Hyperliquid's account actions, signed by the wallet that owns the
    // account: approving makbots' trading key (which can't withdraw), and
    // withdrawals to this same wallet. Hyperliquid signs them for Arbitrum's
    // chain id, with no verifying contract.
    {
      name: 'Hyperliquid account actions',
      method: 'eth_signTypedData_v4' as const,
      action: 'ALLOW' as const,
      conditions: [
        {
          field_source: 'ethereum_typed_data_domain' as const,
          field: 'verifyingContract' as const,
          operator: 'eq' as const,
          value: HYPERLIQUID_SIGNING.verifyingContract,
        },
        {
          field_source: 'ethereum_typed_data_domain' as const,
          field: 'chainId' as const,
          operator: 'eq' as const,
          value: String(HYPERLIQUID_SIGNING.chainId),
        },
      ],
    },
    ...polymarketRules(depositWallet),
    // Off for now (LIMITLESS_ON): bump POLICY_VERSION when it's turned on.
    ...(LIMITLESS_ON ? limitlessRules() : []),
  ];
  for await (const found of privy.policies().list())
    if (found.name === POLICY_NAME && found.chain_type === 'ethereum')
      return privy.policies()._update(found.id, { rules });
  return privy.policies().create({
    version: '1.0',
    name: POLICY_NAME,
    chain_type: 'ethereum',
    rules,
  });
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

/** Privy turned the request down (a 4xx) for a reason matching `reason`. */
function refused(error: unknown, reason: RegExp) {
  return (
    error instanceof APIError &&
    !!error.status &&
    error.status >= 400 &&
    error.status < 500 &&
    reason.test(errorText(error))
  );
}

/**
 * Privy's refusal of a send, said so the user knows what to do: too little
 * for the network fee, with fee sponsorship (set up in the Privy dashboard)
 * not covering it, or the app out of gas credits. Undefined when it's about
 * something else.
 */
export function feeRefusal(
  text: string,
  network: WalletNetwork,
): string | undefined {
  const said = ` (Privy said: ${text})`;
  const coin = network.native.symbol;
  const sponsorship = `turn on fee sponsorship in their Privy app (${PRIVY_FEE_SETTINGS}): "Sponsor gas fees" (the Privy app pays, from its gas credits) or "Custom gas payment tokens" with USDC on ${network.name} (the wallet pays in USDC)`;
  if (/gas credits/i.test(text))
    return `The user's Privy app is out of gas credits to pay network fees. They can add credits in the Privy dashboard under Billing, or send a little ${coin} to the wallet on ${network.name}. Nothing was sent.${said}`;
  if (/insufficient funds/i.test(text))
    return network.testnet
      ? undefined
      : `The wallet doesn't hold enough on ${network.name} for this and its network fee. The user can send a little ${coin} there, or ${sponsorship}. Nothing was sent.${said}`;
  if (/sponsor|gas payment|paymaster/i.test(text))
    return `The wallet has too little ${coin} on ${network.name} for the network fee, and the user's Privy app isn't set up to cover it there. The user can send a little ${coin} there, or ${sponsorship}. Nothing was sent.${said}`;
  return undefined;
}
