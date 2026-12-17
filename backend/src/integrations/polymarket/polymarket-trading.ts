import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { encodeFunctionData, erc20Abi, type Address } from 'viem';
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { fromUnits, toUnits } from '../amounts.js';
import { SetupChecks } from '../grants/setup-checks.js';
import { NeedsSetupError, ToolInputError } from '../integration-tools.js';
import type {
  LiveAccount,
  LiveDeposits,
  LiveVenue,
} from '../predictions/prediction-venue.js';
import { Wallets } from '../wallet/wallet.client.js';
import { DappWallets, type Dapp } from '../wallets/dapp-wallets.js';
import {
  PolymarketClob,
  type BuilderCreds,
  type LiveAccount as ClobAccount,
} from './polymarket-clob.js';

/** The smallest live bet, in USD (Polymarket's own minimum for a market buy). */
export const MIN_LIVE_BET_USD = 1;
/** Signed-in accounts are kept this long (no new sign-in per bet). */
const ACCOUNT_TTL = 10 * 60_000;
/** Deposits through Polymarket's bridge: the networks, and its minimum. */
export const DEPOSIT_NETWORKS = [
  'base',
  'arbitrum',
  'polygon',
  'optimism',
] as const;
type DepositNetwork = (typeof DEPOSIT_NETWORKS)[number];
const MIN_DEPOSIT_USD = 3;

export const POLYMARKET_DAPP: Dapp = {
  name: 'Polymarket',
  runs: 'Deposits to Polymarket go',
  networks: { altana: [], privy: DEPOSIT_NETWORKS },
};

const round = (n: number, decimals: number) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;

const NO_ACCOUNT =
  'Live bets go from your own Polymarket account: connect it with a Builder API key you make on polymarket.com (Settings → Builders). Paper bets work without it.';

/** What's stored to approve a deposit: the amount and network, and the bridge card. */
export interface DepositApproval {
  amount: string;
  network: DepositNetwork;
  checkout: Record<string, unknown>;
}

/**
 * Live Polymarket bets from the user's own account (its LiveVenue): their
 * Builder API key and a Deposit Wallet owned by their Privy wallet (it
 * signs; the Deposit Wallet holds the pUSD and the shares). Connects and
 * sets up the account, places and redeems orders, and adds funds through
 * Polymarket's bridge. The bets themselves (rules, positions, settling)
 * are the shared core's (../predictions/prediction-live.ts).
 */
@Injectable()
export class PolymarketTrading implements LiveVenue, OnModuleInit {
  readonly minBetUsd = MIN_LIVE_BET_USD;
  readonly fundsWords = 'the Polymarket account';
  readonly fundsSymbol = 'pUSD';
  readonly fundHint =
    'the user can add funds from their wallet (prediction_deposit).';
  /** Orders are in hundredths of a share. */
  readonly shareStep = 0.01;
  readonly deposits: LiveDeposits = {
    networks: DEPOSIT_NETWORKS,
    review: (userId, agentId, amount, from) =>
      this.reviewDeposit(userId, agentId, amount, from),
    send: (userId, agentId, approved) =>
      this.deposit(userId, agentId, approved as DepositApproval),
  };

  private readonly logger = new Logger(PolymarketTrading.name);
  private readonly accounts = new Map<
    string,
    { account: ClobAccount; until: number }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    private readonly wallets: Wallets,
    private readonly dapps: DappWallets,
    private readonly clob: PolymarketClob,
    private readonly setups: SetupChecks,
  ) {}

  /** A setup request (NeedsSetupError) is done once the account is connected. */
  onModuleInit() {
    this.setups.register('polymarket', {
      what: 'your Polymarket account for live bets',
      ready: async (userId) =>
        !!(
          await this.prisma.polymarketAccount.findUnique({
            where: { userId },
            select: { depositWallet: true },
          })
        )?.depositWallet,
    });
  }

  /** The account, ready to trade: Polymarket must take orders from where makbots' server is. */
  async open(userId: string): Promise<LiveAccount> {
    const account = await this.account(userId);
    await this.inRegion();
    return {
      balanceUsd: () => account.balanceUsd(),
      buy: ({ outcome, usd, maxPrice }) =>
        account.buy({ assetId: outcome.assetId, usd, maxPrice }),
      sell: ({ tokenId, shares, minPrice }) =>
        account.sell({ assetId: tokenId, shares, minPrice }),
      redeem: (market) => account.redeem(market.id),
    };
  }

  // ─── The account ─────────────────────────────────────────────────────

  /**
   * Connects the user's Polymarket account with their Builder API key:
   * signs in with their Privy wallet, makes their Deposit Wallet (gasless)
   * if it doesn't exist, lets the wallet sign its batches, sets up the
   * exchanges' allowances and gets its deposit address. Each step is
   * skipped when done, so connecting again finishes what didn't.
   */
  async connect(userId: string, builder: BuilderCreds) {
    const creds = {
      key: builder.key?.trim() ?? '',
      secret: builder.secret?.trim() ?? '',
      passphrase: builder.passphrase?.trim() ?? '',
    };
    if (!creds.key || !creds.secret || !creds.passphrase)
      throw new ToolInputError(
        'Enter the Builder API key, its secret and its passphrase, as polymarket.com shows them once when the key is made.',
      );
    const addresses = await this.wallets.addresses(userId);
    if (!addresses)
      throw new ToolInputError(
        'Connect the Privy wallet first (Apps → Wallet): it signs for the Polymarket account.',
      );
    const signer = addresses.evm.toLowerCase();
    const before = await this.prisma.polymarketAccount.findUnique({
      where: { userId },
    });
    // New keys, or another wallet: a fresh sign-in.
    const same =
      before?.signer === signer &&
      this.secrets.decrypt(before.encryptedBuilder) === JSON.stringify(creds);
    this.accounts.delete(userId);
    const account = await this.clob.open(
      this.signerFor(userId, addresses.evm),
      creds,
      same && before.depositWallet
        ? { wallet: before.depositWallet, credentials: this.clobOf(before) }
        : undefined,
    );
    const data = {
      signer,
      depositWallet: account.wallet,
      encryptedBuilder: this.secrets.encrypt(JSON.stringify(creds)),
      keyHint: creds.key.slice(-4),
      encryptedClob: this.secrets.encrypt(JSON.stringify(account.credentials)),
      ...(!same && { approvedAt: null, bridgeAddress: null }),
    };
    await this.prisma.polymarketAccount.upsert({
      where: { userId },
      create: { userId, ...data },
      update: data,
    });
    // The wallet may sign the Deposit Wallet's batches from now on.
    await this.wallets.refreshPolicy(userId);
    await this.ready(userId, account);
    return this.view(userId);
  }

  async disconnect(userId: string) {
    this.accounts.delete(userId);
    await this.prisma.polymarketAccount.deleteMany({ where: { userId } });
    return { disconnected: true };
  }

  /** The account as the app shows it (never the keys): its Deposit Wallet, pUSD and whether it's set up. */
  async view(userId: string) {
    const row = await this.prisma.polymarketAccount.findUnique({
      where: { userId },
    });
    if (!row) return { connected: false as const };
    const balanceUsd = await this.account(userId)
      .then((a) => a.balanceUsd())
      .then((n) => round(n, 2))
      .catch((error: unknown) => {
        this.logger.warn(`Polymarket balance for ${userId}: ${String(error)}`);
        return null;
      });
    return {
      connected: true as const,
      keyHint: row.keyHint,
      signer: row.signer,
      depositWallet: row.depositWallet,
      bridgeAddress: row.bridgeAddress,
      ready: Boolean(row.approvedAt),
      balanceUsd,
      link: row.depositWallet
        ? `https://polygonscan.com/address/${row.depositWallet}`
        : null,
    };
  }

  // ─── Deposits ────────────────────────────────────────────────────────

  /**
   * A deposit from the Privy wallet's USDC on a network (Base unless asked,
   * or the first that holds enough) to Polymarket's bridge address for
   * the Deposit Wallet: it arrives as pUSD in a few minutes.
   */
  async reviewDeposit(
    userId: string,
    agentId: string,
    amount: string,
    from?: string,
  ) {
    const p = await this.prepareDeposit(userId, agentId, amount, from);
    if (p.problems.length)
      throw new ToolInputError(`${p.problems.join(' ')} Nothing was sent.`);
    const { wallet, token, units, network, bridge, depositWallet } = p;
    const [fee, limit] = await Promise.all([
      wallet.networkFee(80_000n),
      wallet.limit(agentId),
    ]);
    const words = fromUnits(units, token.decimals);
    const approval: DepositApproval = {
      amount: words,
      network,
      checkout: {
        app: 'polymarket',
        walletApp: wallet.walletApp,
        from: {
          key: wallet.chain.key,
          name: wallet.chain.name,
          family: wallet.chain.family,
          mainnet: wallet.chain.mainnet,
        },
        to: {
          key: 'polymarket',
          name: 'Polymarket',
          family: 'evm',
          mainnet: true,
        },
        wallet: wallet.address,
        recipient: depositWallet,
        send: { symbol: 'USDC', amount: words },
        receive: { symbol: 'pUSD', amount: words },
        arrives: 'in a few minutes',
        route: `Through Polymarket's bridge (${bridge}), credited as pUSD to the Polymarket account's Deposit Wallet. ${fromUnits(p.has - units, token.decimals)} USDC stays in the wallet on ${wallet.chain.name}.`,
        ...(fee && { fees: `network fee ${fee}` }),
        ...(limit && { spendingLimit: limit }),
      },
    };
    return {
      input: approval,
      title: `Add ${words} USDC to Polymarket from ${wallet.chain.name}`,
      detail: [
        `Send: ${words} USDC from the Privy wallet on ${wallet.chain.name}`,
        `To: Polymarket's bridge, credited as pUSD to ${depositWallet} in a few minutes`,
      ].join('\n'),
    };
  }

  async deposit(userId: string, agentId: string, approved: DepositApproval) {
    const p = await this.prepareDeposit(
      userId,
      agentId,
      approved.amount,
      approved.network,
    );
    if (p.problems.length)
      throw new ToolInputError(`${p.problems.join(' ')} Nothing was sent.`);
    const { wallet, token, units, bridge } = p;
    const words = fromUnits(units, token.decimals);
    const result = await wallet.send(
      agentId,
      [
        {
          to: token.address as Address,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'transfer',
            args: [bridge as Address, units],
          }),
          step: `sending ${words} USDC to Polymarket's bridge`,
        },
      ],
      [
        {
          to: token.address as Address,
          signature: 'transfer(address,uint256)',
        },
      ],
    );
    this.accounts.delete(userId);
    const link = result.hash
      ? `${wallet.chain.explorer}/tx/${result.hash}`
      : undefined;
    return {
      deposited: `${words} USDC from ${wallet.chain.name}`,
      arrives: 'as pUSD in the Polymarket account in a few minutes',
      ...(link && { link }),
      bridged: {
        ...(link && { link }),
        note: result.pending
          ? 'Sent, still being confirmed: it reaches Polymarket a few minutes after.'
          : 'Reaches your Polymarket account as pUSD in a few minutes',
      },
    };
  }

  private async prepareDeposit(
    userId: string,
    agentId: string,
    amount: string,
    from?: string,
  ) {
    const problems: string[] = [];
    let units = 0n;
    try {
      units = toUnits(amount, 6);
    } catch {
      problems.push('The amount must be a plain number, e.g. "25".');
    }
    if (from && !DEPOSIT_NETWORKS.includes(from as DepositNetwork))
      throw new ToolInputError(
        `Deposits to Polymarket go from ${DEPOSIT_NETWORKS.join(', ')}, not "${from}".`,
      );
    const row = await this.prisma.polymarketAccount.findUnique({
      where: { userId },
    });
    if (!row?.depositWallet)
      throw new NeedsSetupError('polymarket', NO_ACCOUNT);
    const bridge =
      row.bridgeAddress ?? (await this.bridgeFor(userId, row.depositWallet));
    const network =
      (from as DepositNetwork | undefined) ??
      (await this.richest(userId, units));
    const wallet = await this.dapps.pick(
      userId,
      network,
      POLYMARKET_DAPP,
      'privy',
    );
    const token = wallet.known.find((t) => t.symbol === 'USDC');
    if (!token)
      throw new ToolInputError(
        `The wallet can't hold USDC on ${wallet.chain.name}.`,
      );
    const has = await wallet.balance(token);
    if (units > 0n && units < toUnits(String(MIN_DEPOSIT_USD), 6))
      problems.push(`Deposit at least ${MIN_DEPOSIT_USD} USDC.`);
    if (units > 0n && has < units)
      problems.push(
        `The wallet has ${fromUnits(has, token.decimals)} USDC on ${wallet.chain.name}${from ? '' : ', and no network holds enough'}.`,
      );
    if (units > 0n) {
      const ready = await wallet.ready(agentId, {
        spends: { token, units },
        tokens: [token],
        contracts: [
          {
            to: token.address as Address,
            signature: 'transfer(address,uint256)',
          },
        ],
      });
      problems.push(...ready.problems);
    }
    return {
      wallet,
      token,
      units,
      has,
      network,
      bridge,
      depositWallet: row.depositWallet,
      problems,
    };
  }

  /** Base if it holds enough USDC, else the first deposit network that does, else Base. */
  private async richest(
    userId: string,
    units: bigint,
  ): Promise<DepositNetwork> {
    for (const network of DEPOSIT_NETWORKS) {
      const wallet = await this.dapps
        .pick(userId, network, POLYMARKET_DAPP, 'privy')
        .catch(() => undefined);
      const token = wallet?.known.find((t) => t.symbol === 'USDC');
      if (wallet && token && (await wallet.balance(token)) >= units)
        return network;
    }
    return 'base';
  }

  // ─── Inside ──────────────────────────────────────────────────────────

  /** The user's signed-in account, set up (allowances, deposit address) if it wasn't. */
  private async account(userId: string): Promise<ClobAccount> {
    const cached = this.accounts.get(userId);
    if (cached && cached.until > Date.now()) return cached.account;
    const row = await this.prisma.polymarketAccount.findUnique({
      where: { userId },
    });
    if (!row?.depositWallet)
      throw new NeedsSetupError('polymarket', NO_ACCOUNT);
    const addresses = await this.wallets.addresses(userId);
    if (!addresses || addresses.evm.toLowerCase() !== row.signer)
      throw new NeedsSetupError(
        'polymarket',
        "The Privy wallet that signs for your Polymarket account isn't connected any more: connect the wallet again, then your Polymarket account.",
      );
    const account = await this.clob.open(
      this.signerFor(userId, addresses.evm),
      JSON.parse(this.secrets.decrypt(row.encryptedBuilder)) as BuilderCreds,
      { wallet: row.depositWallet, credentials: this.clobOf(row) },
    );
    if (!row.approvedAt || !row.bridgeAddress)
      await this.ready(userId, account);
    this.accounts.set(userId, { account, until: Date.now() + ACCOUNT_TTL });
    return account;
  }

  /** Finishes the account's setup: the exchanges' allowances, then its deposit address. */
  private async ready(userId: string, account: ClobAccount) {
    const row = await this.prisma.polymarketAccount.findUniqueOrThrow({
      where: { userId },
    });
    if (!row.approvedAt) {
      await account.setupApprovals();
      await this.prisma.polymarketAccount.update({
        where: { userId },
        data: { approvedAt: new Date() },
      });
    }
    if (!row.bridgeAddress)
      await this.bridgeFor(userId, account.wallet).catch((error: unknown) =>
        this.logger.warn(`Polymarket deposit address: ${String(error)}`),
      );
  }

  private async bridgeFor(userId: string, wallet: string) {
    const bridge = await this.clob.bridgeAddress(wallet);
    await this.prisma.polymarketAccount.update({
      where: { userId },
      data: { bridgeAddress: bridge },
    });
    return bridge;
  }

  private signerFor(userId: string, address: string) {
    return {
      address,
      signTypedData: (typed: Parameters<Wallets['signTypedData']>[1]) =>
        this.wallets.signTypedData(userId, typed),
    };
  }

  private clobOf(row: { encryptedClob: string | null }) {
    return row.encryptedClob
      ? (JSON.parse(this.secrets.decrypt(row.encryptedClob)) as object)
      : undefined;
  }

  /** Polymarket refuses orders from some countries: checked from makbots' server before each one. */
  private async inRegion() {
    const geo = await this.clob.geoblock().catch((error: unknown) => {
      throw new ToolInputError(
        `Couldn't check that Polymarket takes orders from makbots' server (${String(error)}), so nothing was placed. Try again shortly.`,
      );
    });
    if (geo.blocked)
      throw new ToolInputError(
        `Polymarket doesn't take orders from where makbots' server is (${geo.country ?? 'its region'}), so live bets can't be placed now. Paper bets still work.`,
      );
  }
}
