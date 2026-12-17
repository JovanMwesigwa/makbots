import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  encodeFunctionData,
  erc20Abi,
  getAddress,
  maxUint256,
  parseAbi,
  zeroHash,
  type Address,
} from 'viem';
import { PrismaService } from '../../prisma/prisma.service.js';
import { SetupChecks } from '../grants/setup-checks.js';
import {
  IntegrationApiError,
  NeedsAccessError,
  NeedsSetupError,
  ToolInputError,
} from '../integration-tools.js';
import type { Market } from '../predictions/prediction-markets.js';
import type {
  LiveAccount,
  LiveFill,
  LiveVenue,
} from '../predictions/prediction-venue.js';
import { EvmChains } from '../wallet/evm-chains.js';
import { WALLET_NETWORKS } from '../wallet/wallet-network.js';
import { Wallets } from '../wallet/wallet.client.js';
import {
  DappWallets,
  type Dapp,
  type DappWallet,
  type WalletCall,
} from '../wallets/dapp-wallets.js';
import {
  LIMITLESS_CTF,
  LIMITLESS_EXCHANGES,
  LIMITLESS_ORDER_TYPES,
  LIMITLESS_USDC,
  limitlessDomain,
} from './limitless-contracts.js';
import type { LimitlessMarket } from './limitless-markets.js';
import {
  FeeRateMismatch,
  LimitlessPartner,
  type LimitlessExecution,
  type LimitlessOrder,
} from './limitless-partner.js';
import { LimitlessApi } from './limitless.api.js';

/** Limitless as the wallet layer sees it: on Base, from the Privy wallet. */
export const LIMITLESS_DAPP: Dapp = {
  name: 'Limitless',
  networks: { altana: [], privy: ['base'] },
};

/** Limitless's network. */
const BASE = WALLET_NETWORKS.find((n) => n.key === 'base')!;

/** Amounts are in millionths (USDC and shares alike). */
const UNIT = 1_000_000;
/** Prices are in thousandths (0.001 to 0.999), and orders in thousandths of a share. */
const TICK = 1_000;
/** The smallest live bet, in USD. */
export const MIN_LIVE_BET_USD = 1;

const NO_ACCOUNT =
  'Live bets on Limitless go from your own Limitless account, made for your Privy wallet (which signs every bet and holds the USDC on Base). It takes one click.';

const CTF_ABI = parseAbi([
  'function balanceOf(address account, uint256 id) view returns (uint256)',
  'function isApprovedForAll(address account, address operator) view returns (bool)',
  'function setApprovalForAll(address operator, bool approved)',
  'function redeemPositions(address collateralToken, bytes32 parentCollectionId, bytes32 conditionId, uint256[] indexSets)',
]);
const ADAPTER_ABI = parseAbi([
  'function redeemPositions(bytes32 conditionId, uint256[] amounts)',
]);

/** The contracts a market's orders go through: its exchange, fee module and adapter. */
interface Venue {
  exchange: Address;
  feeModule: Address | null;
  adapter: Address | null;
  feeModuleType: string | null;
}

/**
 * Live Limitless bets (its LiveVenue), with makbots as a Limitless partner:
 * each user's own Limitless account is a profile makbots made for their
 * Privy wallet, which owns it (proven by signing Limitless's message),
 * signs every order and holds the USDC and the shares on Base. Orders go
 * through makbots' partner token on the account's behalf; allowances and
 * redeeming are the wallet's own transactions. The bets themselves (rules,
 * positions, settling) are the shared core's (../predictions).
 */
@Injectable()
export class LimitlessTrading implements LiveVenue, OnModuleInit {
  private readonly logger = new Logger(LimitlessTrading.name);
  readonly minBetUsd = MIN_LIVE_BET_USD;
  readonly fundsWords = 'your Privy wallet on Base';
  readonly fundsSymbol = 'USDC';
  readonly fundHint =
    'add USDC on Base to the Privy wallet (its address is on the Wallet app), with a little ETH on Base for network fees.';
  readonly shareStep = 0.001;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: Wallets,
    private readonly dapps: DappWallets,
    private readonly partner: LimitlessPartner,
    private readonly api: LimitlessApi,
    private readonly setups: SetupChecks,
    private readonly evm: EvmChains,
  ) {}

  /** A setup request (NeedsSetupError) is done once the account is made. */
  onModuleInit() {
    this.setups.register('limitless', {
      what: 'your Limitless account for live bets',
      ready: async (userId) =>
        (await this.prisma.limitlessAccount.count({ where: { userId } })) > 0,
    });
  }

  /** Is makbots set up as a Limitless partner (live bets possible at all)? */
  get available() {
    return this.partner.configured;
  }

  // ─── The account ─────────────────────────────────────────────────────

  /**
   * Makes (or finds again) the user's Limitless account for their Privy
   * wallet: one click, safe to repeat. The wallet signs Limitless's
   * message to prove it owns it.
   */
  async connect(userId: string) {
    this.mustBeAvailable();
    const addresses = await this.wallets.addresses(userId);
    if (!addresses)
      throw new NeedsAccessError(
        'wallet',
        'Your Limitless account is made for your Privy wallet: connect the wallet first.',
      );
    const account = getAddress(addresses.evm);
    let profileId = await this.partner.findAccount(account);
    if (profileId === null) {
      const message = await this.partner.signingMessage();
      const signature = await this.wallets.signMessage(userId, message);
      const made = await this.partner.createAccount({
        account,
        message,
        signature,
      });
      profileId =
        made === 'exists' ? await this.partner.findAccount(account) : made;
      if (profileId === null)
        throw new IntegrationApiError(
          502,
          "Limitless made the account but didn't say which; try again.",
        );
    }
    const data = { profileId, account: account.toLowerCase() };
    const before = await this.prisma.limitlessAccount.findUnique({
      where: { userId },
    });
    await this.prisma.limitlessAccount.upsert({
      where: { userId },
      create: { userId, ...data },
      // Another wallet: its allowances are its own.
      update: {
        ...data,
        ...(before?.account !== data.account && { approved: [] }),
      },
    });
    return this.view(userId);
  }

  /** Forgets the account here. It, and what's in the wallet, stay the user's. */
  async disconnect(userId: string) {
    await this.prisma.limitlessAccount.deleteMany({ where: { userId } });
    return { disconnected: true };
  }

  /** The account as the app shows it: the wallet, its USDC on Base, and whether live bets are on at all. */
  async view(userId: string) {
    const row = await this.prisma.limitlessAccount.findUnique({
      where: { userId },
    });
    if (!row) return { connected: false as const, available: this.available };
    const balanceUsd = await this.wallet(userId)
      .then((w) => this.usdcOf(w))
      .catch((error: unknown) => {
        this.logger.warn(`Limitless balance for ${userId}: ${String(error)}`);
        return null;
      });
    return {
      connected: true as const,
      available: this.available,
      profileId: row.profileId,
      account: row.account,
      balanceUsd,
      link: `https://basescan.org/address/${row.account}`,
    };
  }

  /** The account, ready to trade. */
  async open(userId: string): Promise<LiveAccount> {
    this.mustBeAvailable();
    const row = await this.prisma.limitlessAccount.findUnique({
      where: { userId },
    });
    if (!row) throw new NeedsSetupError('limitless', NO_ACCOUNT);
    const addresses = await this.wallets.addresses(userId);
    if (!addresses || addresses.evm.toLowerCase() !== row.account)
      throw new NeedsSetupError(
        'limitless',
        "The Privy wallet your Limitless account was made for isn't connected any more: connect the wallet, then make the account again for it.",
      );
    const wallet = await this.wallet(userId);
    const account = { userId, profileId: row.profileId, wallet };
    return {
      balanceUsd: () => this.usdcOf(wallet),
      buy: (order) => this.buy(account, order),
      sell: (order) => this.sell(account, order),
      redeem: (market) => this.redeem(account, market),
    };
  }

  // ─── Orders ──────────────────────────────────────────────────────────

  /** Buys at most `usd` of the outcome at no more than `maxPrice` a share (fill and kill). */
  private async buy(
    account: Account,
    order: {
      market: Market;
      outcome: Market['outcomes'][number];
      usd: number;
      maxPrice: number;
    },
  ): Promise<LiveFill> {
    const raw = await this.api.market(order.market.id);
    const venue = this.venueOf(raw);
    const price = ticks(order.maxPrice, 'down');
    // Thousandths of a share, at most what `usd` pays for at that price.
    const contracts =
      Math.floor((order.usd * UNIT * TICK) / price / TICK) * TICK;
    const cost = Math.ceil((contracts * price) / TICK);
    if (contracts <= 0 || cost < 100)
      throw new ToolInputError('That bet is too small for Limitless.');
    await this.allow(account, venue, 'buy');
    const execution = await this.place(account, raw, venue, {
      tokenId: order.outcome.tokenId,
      side: 0,
      price,
      makerAmount: cost,
      takerAmount: contracts,
    });
    const totals = filled(execution);
    return {
      shares: Number(totals.contractsNet) / UNIT,
      usd: Number(totals.usdGross) / UNIT,
    };
  }

  /** Sells `shares` at no less than `minPrice` a share (fill and kill). */
  private async sell(
    account: Account,
    order: {
      marketId: string;
      tokenId: string;
      shares: number;
      minPrice: number;
    },
  ): Promise<LiveFill> {
    const raw = await this.api.market(order.marketId);
    const venue = this.venueOf(raw);
    const price = ticks(order.minPrice, 'up');
    const contracts = Math.floor((order.shares * UNIT) / TICK) * TICK;
    if (contracts <= 0) return { shares: 0, usd: 0 };
    await this.allow(account, venue, 'sell');
    const execution = await this.place(account, raw, venue, {
      tokenId: order.tokenId,
      side: 1,
      price,
      makerAmount: contracts,
      takerAmount: Math.floor((contracts * price) / TICK),
    });
    const totals = filled(execution);
    return {
      shares: Number(totals.contractsGross) / UNIT,
      usd: Number(totals.usdNet) / UNIT,
    };
  }

  /** Signs the order with the wallet and places it on the account's behalf: again at the fee rate Limitless expects, if it says so. */
  private async place(
    account: Account,
    raw: LimitlessMarket,
    venue: Venue,
    o: {
      tokenId: string;
      side: 0 | 1;
      price: number;
      makerAmount: number;
      takerAmount: number;
    },
    feeRateBps = venue.feeModuleType === 'COLLATERAL' ? 0 : 300,
    again = true,
  ): Promise<LimitlessExecution> {
    const maker = account.wallet.address;
    const unsigned = {
      salt: Date.now() * 1000 + Math.floor(Math.random() * 1000),
      maker,
      signer: maker,
      taker: '0x0000000000000000000000000000000000000000',
      tokenId: o.tokenId,
      makerAmount: o.makerAmount,
      takerAmount: o.takerAmount,
      expiration: '0',
      nonce: 0,
      feeRateBps,
      side: o.side,
      signatureType: 0 as const,
    };
    const signature = await this.wallets.signTypedData(account.userId, {
      domain: limitlessDomain(venue.exchange),
      types: LIMITLESS_ORDER_TYPES,
      primaryType: 'Order',
      message: Object.fromEntries(
        Object.entries(unsigned).map(([k, v]) => [k, String(v)]),
      ),
    });
    const order: LimitlessOrder = {
      ...unsigned,
      price: o.price / TICK,
      signature,
    };
    try {
      return await this.partner.order({
        order,
        profileId: account.profileId,
        marketSlug: raw.slug,
        orderType: 'FAK',
      });
    } catch (error) {
      if (error instanceof FeeRateMismatch && again)
        return this.place(account, raw, venue, o, error.expected, false);
      throw error;
    }
  }

  // ─── The wallet ──────────────────────────────────────────────────────

  private wallet(userId: string) {
    return this.dapps.pick(userId, 'base', LIMITLESS_DAPP, 'privy');
  }

  private async usdcOf(wallet: DappWallet) {
    const usdc = wallet.known.find((t) => t.symbol === 'USDC');
    if (!usdc) return 0;
    return Number(await wallet.balance(usdc)) / UNIT;
  }

  /**
   * The wallet lets the market's exchange move its USDC (buying) or its
   * shares (selling, and the adapter's redeeming): approved once, on-chain,
   * from the wallet, then remembered.
   */
  private async allow(
    account: Account,
    venue: Venue,
    use: 'buy' | 'sell' | 'redeem',
  ) {
    const row = await this.prisma.limitlessAccount.findUniqueOrThrow({
      where: { userId: account.userId },
    });
    const owner = account.wallet.address;
    const wanted: {
      key: string;
      call: WalletCall;
      has: () => Promise<boolean>;
    }[] = [];
    const usdc = (spender: Address, name: string) =>
      wanted.push({
        key: `usdc:${spender.toLowerCase()}`,
        call: {
          to: LIMITLESS_USDC as Address,
          data: encodeFunctionData({
            abi: erc20Abi,
            functionName: 'approve',
            args: [spender, maxUint256],
          }),
          step: `letting Limitless's ${name} use the wallet's USDC`,
        },
        has: async () =>
          (await this.evm.allowance(
            BASE,
            LIMITLESS_USDC as Address,
            owner,
            spender,
          )) >
          10n ** 12n,
      });
    const shares = (operator: Address, name: string) =>
      wanted.push({
        key: `ctf:${operator.toLowerCase()}`,
        call: {
          to: LIMITLESS_CTF as Address,
          data: encodeFunctionData({
            abi: CTF_ABI,
            functionName: 'setApprovalForAll',
            args: [operator, true],
          }),
          step: `letting Limitless's ${name} move the wallet's shares`,
        },
        has: async () =>
          (await this.evm.read(BASE, {
            address: LIMITLESS_CTF as Address,
            abi: CTF_ABI,
            functionName: 'isApprovedForAll',
            args: [owner, operator],
          })) === true,
      });
    if (use === 'buy') {
      usdc(venue.exchange, 'exchange');
      if (venue.feeModule) usdc(venue.feeModule, 'fee module');
    }
    if (use === 'sell') {
      shares(venue.exchange, 'exchange');
      if (venue.adapter) shares(venue.adapter, 'adapter');
    }
    if (use === 'redeem' && venue.adapter) shares(venue.adapter, 'adapter');
    const missing: typeof wanted = [];
    for (const w of wanted)
      if (!row.approved.includes(w.key) && !(await w.has())) missing.push(w);
    if (missing.length)
      await account.wallet.send(
        'limitless',
        missing.map((m) => m.call),
        [],
      );
    const keys = wanted
      .map((w) => w.key)
      .filter((k) => !row.approved.includes(k));
    if (keys.length)
      await this.prisma.limitlessAccount.update({
        where: { userId: account.userId },
        data: { approved: { push: keys } },
      });
  }

  /** Redeems the wallet's shares of a decided market, on-chain: the transaction, or null when it holds none. */
  private async redeem(
    account: Account,
    market: Market,
  ): Promise<string | null> {
    const raw = await this.api.market(market.id);
    const venue = this.venueOf(raw);
    if (!raw.conditionId || !raw.tokens) return null;
    const owner = account.wallet.address;
    const held = await Promise.all(
      [raw.tokens.yes, raw.tokens.no].map((id) =>
        this.evm
          .read(BASE, {
            address: LIMITLESS_CTF as Address,
            abi: CTF_ABI,
            functionName: 'balanceOf',
            args: [owner, BigInt(id)],
          })
          .then((n) => BigInt(n as bigint)),
      ),
    );
    if (held.every((n) => n === 0n)) return null;
    const conditionId = raw.conditionId as `0x${string}`;
    const call: WalletCall = venue.adapter
      ? {
          to: venue.adapter,
          data: encodeFunctionData({
            abi: ADAPTER_ABI,
            functionName: 'redeemPositions',
            args: [conditionId, held],
          }),
          step: 'redeeming the shares',
        }
      : {
          to: LIMITLESS_CTF as Address,
          data: encodeFunctionData({
            abi: CTF_ABI,
            functionName: 'redeemPositions',
            args: [LIMITLESS_USDC as Address, zeroHash, conditionId, [1n, 2n]],
          }),
          step: 'redeeming the shares',
        };
    await this.allow(account, venue, 'redeem');
    const sent = await account.wallet.send('limitless', [call], []);
    return sent.hash ?? null;
  }

  // ─── Inside ──────────────────────────────────────────────────────────

  /** The market's contracts: only Limitless's exchanges known here (the wallet signs for no other). */
  private venueOf(raw: LimitlessMarket): Venue {
    const known = LIMITLESS_EXCHANGES.find(
      (v) => v.exchange.toLowerCase() === raw.venue?.exchange?.toLowerCase(),
    );
    if (!known)
      throw new ToolInputError(
        "This Limitless market trades on an exchange makbots doesn't place bets on yet: practice bets work on it.",
      );
    return {
      exchange: getAddress(known.exchange),
      feeModule: known.feeModule ? getAddress(known.feeModule) : null,
      adapter: known.adapter ? getAddress(known.adapter) : null,
      feeModuleType: raw.venue?.feeModuleType ?? null,
    };
  }

  private mustBeAvailable() {
    if (!this.available)
      throw new ToolInputError(
        "Live bets on Limitless aren't switched on for makbots yet: practice bets work there.",
      );
  }
}

interface Account {
  userId: string;
  profileId: number;
  wallet: DappWallet;
}

/** A price in thousandths, rounded the safe way, within Limitless's 0.001 to 0.999. */
function ticks(price: number, way: 'up' | 'down') {
  const t =
    way === 'up'
      ? Math.ceil(price * TICK - 1e-9)
      : Math.floor(price * TICK + 1e-9);
  return Math.min(999, Math.max(1, t));
}

/** What filled: nothing filled, or a settlement that failed, is said in words. */
function filled(execution: LimitlessExecution) {
  if (execution.settlementStatus === 'FAILED')
    throw new IntegrationApiError(
      502,
      `Limitless matched the order but couldn't settle it${execution.reason ? ` (${execution.reason})` : ''}: nothing moved.`,
    );
  const totals = execution.totalsRaw;
  if (!execution.matched || !totals || Number(totals.contractsGross) <= 0)
    return {
      contractsGross: '0',
      contractsNet: '0',
      usdGross: '0',
      usdNet: '0',
    };
  return totals;
}
