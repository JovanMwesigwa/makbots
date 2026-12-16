import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { encodeFunctionData, erc20Abi, type Address } from 'viem';
import type { PredictionPosition } from '../../generated/prisma/client.js';
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { TradeOrdersService } from '../../trading/trade-orders.service.js';
import { fromUnits, toUnits } from '../amounts.js';
import { GrantsService } from '../grants/grants.service.js';
import { ToolInputError } from '../integration-tools.js';
import { Wallets } from '../wallet/wallet.client.js';
import { DappWallets, type Dapp } from '../wallets/dapp-wallets.js';
import {
  PolymarketClob,
  type BuilderCreds,
  type LiveAccount,
} from './polymarket-clob.js';
import {
  buyFill,
  chance,
  betResult,
  dollars,
  outcomeNamed,
  payoutOf,
  resultWords,
  sellFill,
  type Market,
} from './polymarket-markets.js';
import { PolymarketApi } from './polymarket.api.js';
import {
  marketLink,
  nextSettle,
  Polymarket,
  PolymarketSettleQueue,
  VENUE,
} from './polymarket.service.js';
import {
  checkBet,
  checkRules,
  rulesInWords,
  rulesOf,
  type PredictionRulesData,
} from './prediction-rules.js';

/** The smallest live bet, in USD (Polymarket's own minimum for a market buy). */
export const MIN_LIVE_BET_USD = 1;
/** How far past the book's price a market order may fill: 2 cents a share. */
const SLIPPAGE = 0.02;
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

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const round = (n: number, decimals: number) =>
  Math.round(n * 10 ** decimals) / 10 ** decimals;
const startOfDayUtc = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));

const NO_ACCOUNT =
  "The user hasn't connected their Polymarket account for live bets. They connect it in Apps → Polymarket with a Builder API key they make on polymarket.com (Settings → Builders); paper bets work without it.";

interface Reply {
  organisationId: string;
  userId: string;
  agentId: string;
  conversationId?: string | null;
}

/** What's stored to approve a live bet: the order, and its card (`bet`). */
export interface BetApproval {
  marketId: string;
  outcome: string;
  amountUsd: number;
  bet: {
    venue: 'polymarket';
    venueName: 'Polymarket';
    question: string;
    outcome: string;
    link: string;
    amountUsd: number;
    /** The chance it's bought at (average), and about how many shares. */
    price: number;
    shares: number;
    /** What it pays if the outcome wins. */
    payout: number;
    /** The most a share may cost. */
    maxPrice: number;
    balanceUsd: number;
    rules: string[];
    endDate: string | null;
  };
}

/** What's stored to approve a deposit: the amount and network, and the bridge card. */
export interface DepositApproval {
  amount: string;
  network: DepositNetwork;
  checkout: Record<string, unknown>;
}

/**
 * Live Polymarket bets from the user's own account: their Builder API key
 * and a Deposit Wallet owned by their Privy wallet (it signs; the Deposit
 * Wallet holds the pUSD and the shares). Bets are checked against the
 * rules the user set for the agent, in code, when asked for and again when
 * placed; each live bet is a position of its own (so a day's spend and
 * what's open add up exactly). Decided markets are redeemed and announced.
 */
@Injectable()
export class PolymarketLive {
  private readonly logger = new Logger(PolymarketLive.name);
  private readonly accounts = new Map<
    string,
    { account: LiveAccount; until: number }
  >();
  /** One bet at a time per user, so two can't both fit the same room in the rules. */
  private readonly locks = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    private readonly wallets: Wallets,
    private readonly dapps: DappWallets,
    private readonly clob: PolymarketClob,
    private readonly api: PolymarketApi,
    private readonly polymarket: Polymarket,
    private readonly orders: TradeOrdersService,
    private readonly queue: PolymarketSettleQueue,
    private readonly grants: GrantsService,
  ) {}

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

  // ─── Rules ───────────────────────────────────────────────────────────

  async rules(userId: string, agentId: string) {
    const row = await this.prisma.predictionRules.findUnique({
      where: { userId_agentId_venue: { userId, agentId, venue: VENUE } },
    });
    return row ? rulesOf(row) : null;
  }

  /** The agents with access to Polymarket, and each one's rules (null: not set, so it can't bet real money). */
  async allRules(userId: string) {
    const grants = (await this.grants.list(userId)).filter(
      (g) => g.integration === VENUE,
    );
    const rows = await this.prisma.predictionRules.findMany({
      where: {
        userId,
        venue: VENUE,
        agentId: { in: grants.map((g) => g.agentId) },
      },
    });
    return grants.map((g) => {
      const row = rows.find((r) => r.agentId === g.agentId);
      return {
        agentId: g.agentId,
        canBet: g.permissions.includes('trade'),
        rules: row ? rulesOf(row) : null,
      };
    });
  }

  /** Removes an agent's rules: it can't bet real money until they're set again. */
  async clearRules(userId: string, agentId: string) {
    await this.prisma.predictionRules.deleteMany({
      where: { userId, agentId, venue: VENUE },
    });
    return { rules: null };
  }

  async setRules(userId: string, agentId: string, input: unknown) {
    const { rules, problems } = checkRules(input);
    if (!rules) throw new ToolInputError(problems.join(' '));
    const data = {
      maxBetUsd: String(rules.maxBetUsd),
      maxDailyUsd: String(rules.maxDailyUsd),
      maxOpenUsd: String(rules.maxOpenUsd),
      autonomy: rules.autonomy,
      paused: rules.paused,
    };
    await this.prisma.predictionRules.upsert({
      where: { userId_agentId_venue: { userId, agentId, venue: VENUE } },
      create: { userId, agentId, venue: VENUE, ...data },
      update: data,
    });
    return rules;
  }

  /** Pauses or resumes an agent's bets (selling always works). */
  async pause(userId: string, agentId: string, paused: boolean) {
    const { count } = await this.prisma.predictionRules.updateMany({
      where: { userId, agentId, venue: VENUE },
      data: { paused },
    });
    if (!count) throw new NotFoundException('No rules for that agent');
    return { paused };
  }

  /** The rules as an agent proposes them, checked: for the card the user saves. */
  reviewRules(input: unknown) {
    const { rules, problems } = checkRules(input);
    if (!rules) throw new ToolInputError(problems.join(' '));
    return {
      input: { predictionRules: rules },
      title: 'Betting rules on Polymarket',
      detail: rulesInWords(rules).join('\n'),
    };
  }

  // ─── Bets ────────────────────────────────────────────────────────────

  /**
   * A live bet checked against everything (the account, where the server
   * is, the market, the book, the rules, the balance): the card to
   * approve, or every reason it can't go, in words.
   */
  async reviewBet(
    userId: string,
    agentId: string,
    input: { marketId: string; outcome: string; amountUsd: number },
  ): Promise<{ input: BetApproval; title: string; detail: string }> {
    const amount = round(Number(input.amountUsd), 2);
    if (!(amount >= MIN_LIVE_BET_USD))
      throw new ToolInputError(
        `A live bet is at least ${dollars(MIN_LIVE_BET_USD)}.`,
      );
    const rules = await this.rules(userId, agentId);
    const account = await this.account(userId);
    await this.inRegion();
    const { market, outcome, fill } = await this.quote(input, amount);
    const problems = checkBet(rules, {
      costUsd: amount,
      ...(await this.spent(userId, agentId)),
    });
    const balance = await account.balanceUsd();
    if (balance < amount)
      problems.push(
        `The Polymarket account holds ${dollars(balance)} of pUSD, less than ${dollars(amount)}: the user can add funds (polymarket_deposit).`,
      );
    if (problems.length)
      throw new ToolInputError(`${problems.join(' ')} No bet was placed.`);
    const maxPrice = round(Math.min(0.99, fill.worstPrice + SLIPPAGE), 2);
    const approval: BetApproval = {
      marketId: market.id,
      outcome: outcome.name,
      amountUsd: amount,
      bet: {
        venue: 'polymarket',
        venueName: 'Polymarket',
        question: market.question,
        outcome: outcome.name,
        link: marketLink(market.slug),
        amountUsd: amount,
        price: round(fill.avgPrice, 4),
        shares: round(fill.shares, 2),
        payout: round(fill.shares, 2),
        maxPrice,
        balanceUsd: round(balance, 2),
        rules: rules ? rulesInWords(rules) : [],
        endDate: market.endDate,
      },
    };
    return {
      input: approval,
      title: `Bet ${dollars(amount)} on ${outcome.name}: ${market.question}`,
      detail: [
        `About ${round(fill.shares, 2)} shares at ${chance(fill.avgPrice)} (at most ${chance(maxPrice)} a share)`,
        `Pays about ${dollars(fill.shares)} if ${outcome.name} wins, nothing if not`,
        `From the Polymarket account (${dollars(balance)} of pUSD)`,
      ].join('\n'),
    };
  }

  /** Places a live bet (approved, or on autopilot), checked again first: the fill, as a position. */
  bet(
    reply: Reply,
    approved: Pick<BetApproval, 'marketId' | 'outcome' | 'amountUsd'>,
  ) {
    return this.locked(reply.userId, async () => {
      const review = await this.reviewBet(
        reply.userId,
        reply.agentId,
        approved,
      );
      const { bet } = review.input;
      const { market, outcome } = await this.quote(approved, bet.amountUsd);
      const account = await this.account(reply.userId);
      const filled = await account.buy({
        assetId: outcome.assetId,
        usd: bet.amountUsd,
        maxPrice: bet.maxPrice,
      });
      if (!filled.shares)
        throw new ToolInputError(
          `Nothing filled: the price moved past ${chance(bet.maxPrice)} a share. No money moved; ask again for the price now.`,
        );
      const position = await this.prisma.predictionPosition.create({
        data: {
          organisationId: reply.organisationId,
          userId: reply.userId,
          agentId: reply.agentId,
          conversationId: reply.conversationId ?? null,
          venue: VENUE,
          marketId: market.id,
          question: market.question,
          slug: market.slug,
          outcome: outcome.name,
          tokenId: outcome.assetId,
          paper: false,
          shares: String(round(filled.shares, 6)),
          costUsd: String(round(filled.usd, 6)),
          avgPrice: String(round(filled.usd / filled.shares, 6)),
          endDate: market.endDate ? new Date(market.endDate) : null,
        },
      });
      await this.queue.plan({ userId: reply.userId, at: nextSettle() });
      const avgPrice = filled.usd / filled.shares;
      return {
        live: `Bet placed on Polymarket: ${Polymarket.fillWords(outcome.name, { ...filled, avgPrice })}.`,
        position: this.polymarket.view(position, outcome.price),
        fill: {
          shares: round(filled.shares, 4),
          avgPrice: round(avgPrice, 4),
          usd: round(filled.usd, 2),
          partial: filled.usd < bet.amountUsd - 0.01,
        },
        addedTo: false,
      };
    });
  }

  /** Sells a whole live position at market (no approval: it only takes risk off). */
  async sell(userId: string, positionId: string) {
    if (!UUID.test(positionId))
      throw new ToolInputError(
        'A position id is a UUID, as polymarket_positions gives it.',
      );
    const position = await this.prisma.predictionPosition.findFirst({
      where: { id: positionId, userId, venue: VENUE, paper: false },
    });
    if (!position) throw new NotFoundException('No such live position');
    if (position.status !== 'open')
      throw new ToolInputError('That position is already closed.');
    await this.inRegion();
    const shares = Number(position.shares);
    const quote = sellFill(
      (await this.api.book(position.tokenId)).bids,
      shares,
    );
    if (!quote.shares)
      throw new ToolInputError(
        'Nobody is buying this outcome right now (no bids), so it would not sell. Hold it to the outcome, or try later.',
      );
    // Orders are in hundredths of a share: under one is dust, left as it is.
    const selling = Math.floor(shares * 100) / 100;
    if (selling <= 0)
      throw new ToolInputError(
        'Less than a hundredth of a share: too little to sell.',
      );
    const account = await this.account(userId);
    const sold = await account.sell({
      assetId: position.tokenId,
      shares: selling,
      minPrice: round(Math.max(0.01, quote.worstPrice - SLIPPAGE), 2),
    });
    if (!sold.shares)
      throw new ToolInputError(
        'Nothing sold: the bids moved away. The position is still open.',
      );
    if (sold.shares < selling - 1e-6) {
      // Part sold: what's left stays open, at the same average price.
      const left = shares - sold.shares;
      const avg = Number(position.avgPrice);
      const updated = await this.prisma.predictionPosition.update({
        where: { id: position.id },
        data: {
          shares: String(round(left, 6)),
          costUsd: String(round(left * avg, 6)),
        },
      });
      return {
        sold: `Sold ${round(sold.shares, 2)} of ${round(shares, 2)} shares for ${dollars(sold.usd)}; ${round(left, 2)} are still open (not enough bids for all).`,
        position: this.polymarket.view(updated, null),
      };
    }
    const closed = await this.close(position, {
      status: 'sold',
      exitPrice: sold.usd / sold.shares,
      proceeds: sold.usd,
    });
    return { position: this.polymarket.view(closed, null) };
  }

  /**
   * Settles the user's open live positions whose market is decided:
   * redeems the winning shares for pUSD, closes each and announces it.
   * How many are still open.
   */
  async settle(userId: string): Promise<number> {
    const open = await this.prisma.predictionPosition.findMany({
      where: { userId, venue: VENUE, status: 'open', paper: false },
    });
    if (!open.length) return 0;
    const markets = new Map<string, Market | null>();
    const redeemed = new Map<string, string | null>();
    let left = 0;
    for (const position of open) {
      if (!markets.has(position.marketId))
        markets.set(
          position.marketId,
          await this.polymarket.market(position.marketId).catch(() => null),
        );
      const market = markets.get(position.marketId);
      const pay = market ? payoutOf(market, position.outcome) : null;
      if (!market || pay === null) {
        left++;
        continue;
      }
      const result = betResult(pay);
      if (pay > 0 && !redeemed.has(market.id)) {
        // Once per market: it redeems every paying share the wallet holds (a split's too).
        const hash = await this.account(userId)
          .then((a) => a.redeem(market.id))
          .catch((error: unknown) => {
            this.logger.warn(
              `Redeeming Polymarket market ${market.id} for ${userId}: ${String(error)}`,
            );
            return undefined;
          });
        if (hash === undefined) {
          left++;
          continue;
        }
        redeemed.set(market.id, hash);
      }
      const shares = Number(position.shares);
      const cost = dollars(Number(position.costUsd));
      const closed = await this.close(position, {
        status: 'resolved',
        exitPrice: pay,
        proceeds: shares * pay,
      }).catch(() => null);
      if (!closed) continue;
      const pnl = Number(closed.pnlUsd);
      await this.orders.announce(
        position,
        `🎯 Polymarket: "${position.question}" was decided ${resultWords(market)}. Your ${position.outcome} bet ${result === 'lost' ? `lost: ${cost}` : `${result === 'won' ? 'won' : `was paid ${Math.round(pay * 100)}¢ a share`}: ${dollars(shares * pay)} of pUSD is back in your Polymarket account for ${cost} bet`} (${pnl >= 0 ? '+' : ''}${dollars(pnl)}).`,
        { predictionPositionId: position.id },
      );
    }
    return left;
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
    if (!row?.depositWallet) throw new ToolInputError(NO_ACCOUNT);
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
  private async account(userId: string): Promise<LiveAccount> {
    const cached = this.accounts.get(userId);
    if (cached && cached.until > Date.now()) return cached.account;
    const row = await this.prisma.polymarketAccount.findUnique({
      where: { userId },
    });
    if (!row?.depositWallet) throw new ToolInputError(NO_ACCOUNT);
    const addresses = await this.wallets.addresses(userId);
    if (!addresses || addresses.evm.toLowerCase() !== row.signer)
      throw new ToolInputError(
        "The Privy wallet that signs for the Polymarket account isn't connected any more. The user connects it again in Apps → Wallet, then Polymarket in Apps → Polymarket.",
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
  private async ready(userId: string, account: LiveAccount) {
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

  /** The market, the outcome and what the amount would buy from the book now. */
  private async quote(
    input: { marketId: string; outcome: string },
    amount: number,
  ) {
    const market = await this.polymarket.market(input.marketId);
    if (!market.acceptingOrders)
      throw new ToolInputError(
        'This market has stopped trading: it is decided or about to be.',
      );
    const outcome = outcomeNamed(market, input.outcome);
    if (!outcome?.assetId)
      throw new ToolInputError(
        `This market's outcomes are ${market.outcomes.map((o) => o.name).join(', ')}.`,
      );
    const fill = buyFill((await this.api.book(outcome.tokenId)).asks, amount);
    if (!fill.shares)
      throw new ToolInputError(
        'Nobody is selling this outcome right now (the order book is empty), so a bet would not fill.',
      );
    if (fill.partial)
      throw new ToolInputError(
        `The order book has only about ${dollars(fill.usd)} for sale on ${outcome.name} right now: bet that or less.`,
      );
    if (market.minShares && fill.shares < market.minShares)
      throw new ToolInputError(
        `Polymarket's smallest order here is ${market.minShares} shares (about ${dollars(market.minShares * fill.avgPrice)}): bet more.`,
      );
    return { market, outcome, fill };
  }

  /** What the agent's live bets cost today (UTC), and what its open ones cost. */
  private async spent(userId: string, agentId: string) {
    const where = { userId, agentId, venue: VENUE, paper: false };
    const [today, open] = await Promise.all([
      this.prisma.predictionPosition.findMany({
        where: { ...where, createdAt: { gte: startOfDayUtc() } },
        select: { costUsd: true },
      }),
      this.prisma.predictionPosition.findMany({
        where: { ...where, status: 'open' },
        select: { costUsd: true },
      }),
    ]);
    const sum = (rows: { costUsd: string }[]) =>
      rows.reduce((total, r) => total + Number(r.costUsd), 0);
    return {
      spentTodayUsd: round(sum(today), 2),
      openUsd: round(sum(open), 2),
    };
  }

  private async close(
    position: PredictionPosition,
    exit: { status: 'sold' | 'resolved'; exitPrice: number; proceeds: number },
  ) {
    const pnl = exit.proceeds - Number(position.costUsd);
    const { count } = await this.prisma.predictionPosition.updateMany({
      where: { id: position.id, status: 'open' },
      data: {
        status: exit.status,
        exitPrice: String(round(exit.exitPrice, 6)),
        proceedsUsd: String(round(exit.proceeds, 6)),
        pnlUsd: String(round(pnl, 6)),
        closedAt: new Date(),
      },
    });
    if (!count) throw new ToolInputError('That position is already closed.');
    return this.prisma.predictionPosition.findUniqueOrThrow({
      where: { id: position.id },
    });
  }

  private locked<T>(userId: string, run: () => Promise<T>): Promise<T> {
    const before = this.locks.get(userId) ?? Promise.resolve();
    const next = before.catch(() => undefined).then(run);
    this.locks.set(userId, next);
    const done = () => {
      if (this.locks.get(userId) === next) this.locks.delete(userId);
    };
    // Its own refusal reaches the caller; here it only frees the lock.
    next.then(done, done);
    return next;
  }
}

export type { PredictionRulesData };
