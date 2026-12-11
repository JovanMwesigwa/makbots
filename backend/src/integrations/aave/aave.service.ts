import { Injectable } from '@nestjs/common';
import { getAddress, isAddress, maxUint256 } from 'viem';
import { fromUnits, significant, toUnits } from '../amounts.js';
import { ToolInputError } from '../integration-tools.js';
import type { Token } from '../altana/altana-network.js';
import type { TokenToAdd } from '../altana/altana-settings.js';
import {
  DappWallets,
  type DappWallet,
  type WalletCall,
  type WalletKind,
} from '../wallets/dapp-wallets.js';
import {
  AaveChain,
  approveCall,
  poolCall,
  VARIABLE_RATE,
  type AaveAccount,
  type AaveReserve,
} from './aave.chain.js';
import {
  AAVE,
  AAVE_DAPP,
  BORROW,
  MIN_HEALTH_FACTOR,
  REPAY,
  SUPPLY,
  WITHDRAW,
  type AaveDeployment,
} from './aave-network.js';

/** What can be done on Aave: supplying and withdrawing, borrowing and repaying. */
export type LendingKind = 'supply' | 'withdraw' | 'borrow' | 'repay';

export type Lending = {
  chain: string;
  /** Which wallet, where both are on the network: "altana" or "privy". */
  wallet?: WalletKind;
  /** The token: its symbol or contract address. */
  token: string;
  /** How much, or "all" (withdrawing everything supplied, repaying everything owed). */
  amount: string;
};

/** What the user's approval card shows (the approval's input). */
export interface LendingCheckout {
  /** The wallet integration it's paid from (the card shows its name and logo). */
  walletApp: string;
  kind: LendingKind;
  chain: { key: string; name: string; family: string; mainnet: boolean };
  /** The wallet it's from and to: the position is always its own. */
  wallet: string;
  token: { symbol: string; amount: string };
  /** All of it: the amount is what's there now, interest still adding up. */
  all?: true;
  /** The yearly rate now: what supplying earns, or borrowing costs. */
  apy: string;
  /** In Aave after it (supplying, withdrawing). */
  suppliedAfter?: string;
  /** Owed after it (borrowing, repaying). */
  borrowedAfter?: string;
  /** What the wallet keeps of the token, after it. */
  balanceAfter: string;
  /** With a loan: its health factor now and after ("No loan" with none). Below 2 is `risky`. */
  health?: { now: string; after: string; risky?: true };
  networkFee?: string;
  spendingLimit?: string;
  /** Approving also makes the wallet's key with the passkey (none yet, or renewed). */
  needsKey?: 'new' | 'renew';
  /** A token not added to the wallet yet: approving adds it first. */
  addToken?: TokenToAdd;
}

/** What an Aave action waiting for approval stores. */
export interface LendingApproval {
  lending: Lending;
  checkout: LendingCheckout;
}

/** The Pool's function for each, which the wallet's key must be allowed. */
const SIGNATURE: Record<LendingKind, string> = {
  supply: SUPPLY,
  withdraw: WITHDRAW,
  borrow: BORROW,
  repay: REPAY,
};
/** What's done, in the past ("Nothing was borrowed."). */
const DONE: Record<LendingKind, string> = {
  supply: 'supplied',
  withdraw: 'withdrawn',
  borrow: 'borrowed',
  repay: 'repaid',
};

/** About what an Aave action takes, with the wallet's batch. */
const AAVE_GAS = 400_000n;
const SECONDS_A_YEAR = 31_536_000;
/** A health factor worth pointing out: under it, a fall in prices gets close to liquidation. */
const RISKY_HEALTH = 2;
const BPS = 10_000n;

/** An Aave action worked out: the wallet and network, the token, its market and the amount. */
interface Prepared {
  kind: LendingKind;
  wallet: DappWallet;
  aave: AaveDeployment;
  token: Token;
  reserve: AaveReserve;
  /** What the wallet has supplied of the token. */
  aToken: Token;
  /** What the wallet owes of the token. */
  debtToken: Token;
  /** All of it (withdrawing or repaying). */
  all: boolean;
  /** The amount asked for (none when it's all). */
  amount?: bigint;
}

/** Whether it's ready, and where it leaves the wallet. */
interface Ready {
  problems: string[];
  needsKey?: 'new' | 'renew';
  addToken?: TokenToAdd;
  /** In the wallet, in Aave, and owed, of the token now. */
  has: bigint;
  supplied: bigint;
  owed: bigint;
  /** What it moves: the amount, or all of it. */
  units: bigint;
  health?: LendingCheckout['health'];
}

/**
 * Aave v3 from any of the user's wallets (Altana, Privy) on a network
 * where both are: supplying tokens to earn interest and withdrawing them,
 * borrowing against them and repaying, always the wallet's own position,
 * to and from the wallet. Only the tokens the agent may use; supplying,
 * borrowing and repaying within its spending limit; never a borrow or
 * withdrawal that leaves the loan's health factor under
 * MIN_HEALTH_FACTOR. Each is checked when asked for, and again when the
 * wallet makes it.
 */
@Injectable()
export class AaveService {
  constructor(
    private readonly wallets: DappWallets,
    private readonly chain: AaveChain,
  ) {}

  /** The wallet's Aave position on a network, and the markets for its tokens. */
  async markets(userId: string, chainKey: string, wanted?: WalletKind) {
    const { wallet, aave } = await this.network(userId, chainKey, wanted);
    const { chain, known } = wallet;
    const [usable, found, account] = await Promise.all([
      wallet.usable(),
      Promise.all(
        known.map(async (token) => ({
          token,
          reserve: await this.chain.reserve(wallet.client, aave, token.address),
        })),
      ),
      this.chain.account(wallet.client, aave, wallet.address),
    ]);
    const listed = found.filter(
      (f): f is { token: Token; reserve: AaveReserve } => !!f.reserve,
    );
    const held = await wallet.balances([
      ...listed.map((l) => l.token),
      ...listed.flatMap(({ token, reserve }) => [
        aTokenOf(token, reserve),
        debtTokenOf(token, reserve),
      ]),
    ]);
    const balance = (address: string, token: Token) =>
      amount(held[address.toLowerCase()] ?? 0n, token);
    // By symbol, or with its address when another of the tokens shares it.
    const named = (t: Token) =>
      known.filter((k) => k.symbol === t.symbol).length > 1
        ? `${t.symbol} (${t.address})`
        : t.symbol;
    const unlisted = found.filter((f) => !f.reserve).map((f) => named(f.token));
    return {
      chain: chain.name,
      wallet: wallet.name,
      position: {
        supplied: usd(account.collateral),
        borrowed: usd(account.debt),
        canStillBorrow: `about ${usd(account.availableBorrows)}`,
        healthFactor: healthText(healthNow(account)),
        ...(account.debt > 0n && {
          note: `Aave liquidates below a health factor of 1. You may not borrow or withdraw below ${MIN_HEALTH_FACTOR}.`,
        }),
      },
      markets: listed.map(({ token, reserve }) => ({
        symbol: token.symbol,
        address: token.address,
        supplyApy: apy(reserve.liquidityRate),
        borrowApy: reserve.borrowingEnabled
          ? apy(reserve.borrowRate)
          : "can't be borrowed",
        countsAsCollateral:
          reserve.ltv > 0n
            ? `yes: up to ${Number(reserve.ltv) / 100}% of its value can be borrowed against`
            : 'no: supplying it earns interest, but nothing can be borrowed against it',
        walletHolds: balance(token.address, token),
        supplied: balance(reserve.aToken, token),
        borrowed: balance(reserve.debtToken, token),
        youMayUse: usable.some((u) => same(u.address, token.address)),
        ...(stateOf(reserve) && { status: stateOf(reserve) }),
      })),
      ...(unlisted.length && { noAaveMarket: unlisted }),
      ...(aave.note && { note: aave.note }),
    };
  }

  /** An Aave action to approve: every check (refused with the reasons), and what the user's card shows. */
  async review(
    userId: string,
    agentId: string,
    kind: LendingKind,
    lending: Lending,
  ) {
    const p = await this.prepare(userId, kind, lending);
    const [ready, fee, limit] = await Promise.all([
      this.ready(agentId, p),
      p.wallet.networkFee(AAVE_GAS),
      kind === 'withdraw'
        ? Promise.resolve(undefined)
        : p.wallet.limit(agentId),
    ]);
    if (ready.problems.length)
      throw new ToolInputError(
        `${ready.problems.join(' ')} Nothing was ${DONE[kind]}.`,
      );
    const { token, reserve } = p;
    const { chain } = p.wallet;
    const { units, has, supplied, owed } = ready;
    const inward = kind === 'withdraw' || kind === 'borrow';
    const lends = kind === 'supply' || kind === 'withdraw';
    const checkout: LendingCheckout = {
      walletApp: p.wallet.walletApp,
      kind,
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet: p.wallet.address,
      token: { symbol: token.symbol, amount: fromUnits(units, token.decimals) },
      ...(p.all && { all: true as const }),
      apy: apy(lends ? reserve.liquidityRate : reserve.borrowRate),
      ...(lends
        ? {
            suppliedAfter: amount(
              kind === 'supply' ? supplied + units : supplied - units,
              token,
            ),
          }
        : {
            borrowedAfter: amount(
              kind === 'borrow' ? owed + units : owed - units,
              token,
            ),
          }),
      balanceAfter: amount(inward ? has + units : has - units, token),
      ...(ready.health && { health: ready.health }),
      ...(fee && { networkFee: fee }),
      ...(limit && { spendingLimit: limit }),
      ...(ready.needsKey && { needsKey: ready.needsKey }),
      ...(ready.addToken && { addToken: ready.addToken }),
    };
    const what = `${checkout.token.amount} ${token.symbol}`;
    const [verb, title] = {
      supply: ['Supply', `Supply ${what} to Aave`],
      withdraw: [
        'Withdraw',
        `Withdraw ${p.all ? `all ${token.symbol}` : what} from Aave`,
      ],
      borrow: ['Borrow', `Borrow ${what} from Aave`],
      repay: [
        'Repay',
        `Repay ${p.all ? `all ${token.symbol} owed` : what} to Aave`,
      ],
    }[kind];
    return {
      // The wallet it was checked with, made with the same one.
      input: {
        lending: { ...lending, wallet: p.wallet.kind },
        checkout,
      } satisfies LendingApproval,
      title,
      detail: [
        `${verb}: ${amount(units, token)}`,
        `${lends ? 'Earning' : 'Interest'}: ${checkout.apy} a year`,
        lends
          ? `In Aave after: ${checkout.suppliedAfter}`
          : `Owed after: ${checkout.borrowedAfter}`,
        ...(ready.health
          ? [`Health factor: ${ready.health.now} → ${ready.health.after}`]
          : []),
        `On: ${chain.name}`,
        `From: the ${p.wallet.name} wallet`,
      ].join('\n'),
    };
  }

  /** Makes it from the wallet, after the same checks. */
  async execute(
    userId: string,
    agentId: string,
    kind: LendingKind,
    lending: Lending,
  ) {
    const p = await this.prepare(userId, kind, lending);
    const { problems, units } = await this.ready(agentId, p);
    if (problems.length)
      throw new ToolInputError(
        `${problems.join(' ')} Nothing was ${DONE[kind]}.`,
      );
    const { wallet, aave, token } = p;
    const own = wallet.address;
    const what = amount(units, token);
    const calls: WalletCall[] =
      kind === 'supply'
        ? [
            approveCall(aave, token, units, `approving ${what} for Aave`),
            poolCall(aave, `supplying ${what}`, 'supply', [
              token.address,
              units,
              own,
              0,
            ]),
          ]
        : kind === 'withdraw'
          ? [
              poolCall(aave, `withdrawing ${what}`, 'withdraw', [
                token.address,
                // All: what's there when it runs, interest included.
                p.all ? maxUint256 : units,
                own,
              ]),
            ]
          : kind === 'borrow'
            ? [
                poolCall(aave, `borrowing ${what}`, 'borrow', [
                  token.address,
                  units,
                  VARIABLE_RATE,
                  0,
                  own,
                ]),
              ]
            : [
                // All: what's owed when it runs, so it may take a little
                // more than now (a thousandth, for the interest since).
                approveCall(
                  aave,
                  token,
                  p.all ? units + units / 1000n + 1n : units,
                  `approving ${what} for Aave`,
                ),
                poolCall(aave, `repaying ${what}`, 'repay', [
                  token.address,
                  p.all ? maxUint256 : units,
                  VARIABLE_RATE,
                  own,
                ]),
              ];
    const result = await wallet.send(agentId, calls, [
      { to: aave.pool, signature: SIGNATURE[kind] },
    ]);
    return {
      chain: wallet.chain.name,
      amount: `${p.all ? 'about ' : ''}${what}`,
      ...(result.hash && {
        link: `${wallet.chain.explorer}/tx/${result.hash}`,
      }),
      ...(result.pending && { note: 'Sent, still being confirmed.' }),
    };
  }

  /** The network, the token and its market, and the amount. */
  private async prepare(
    userId: string,
    kind: LendingKind,
    lending: Lending,
  ): Promise<Prepared> {
    const { wallet, aave } = await this.network(
      userId,
      lending.chain,
      lending.wallet,
    );
    // Two of the wallet's tokens may share a symbol (Aave's test USDC and
    // Circle's): the one Aave has a market for.
    const matches = await this.tokens(wallet, lending.token);
    const reserves = await Promise.all(
      matches.map((t) => this.chain.reserve(wallet.client, aave, t.address)),
    );
    const at = Math.max(
      reserves.findIndex((r) => r),
      0,
    );
    const token = matches[at];
    const reserve = reserves[at];
    const all =
      (kind === 'withdraw' || kind === 'repay') &&
      /^all$/i.test(lending.amount.trim());
    const amount = all ? undefined : toUnits(lending.amount, token.decimals);
    if (!reserve)
      throw new ToolInputError(
        `Aave has no ${token.symbol} market on ${wallet.chain.name}.${aave.note ? ` ${aave.note}` : ''}`,
      );
    return {
      kind,
      wallet,
      aave,
      token,
      reserve,
      aToken: aTokenOf(token, reserve),
      debtToken: debtTokenOf(token, reserve),
      all,
      amount,
    };
  }

  /**
   * Whether this agent can make it: the wallet's say (a key that may do
   * this on Aave and use the token, its spending limit), the market open
   * for it, enough in the wallet (supplying, repaying), in Aave
   * (withdrawing) or owed (repaying), and the loan left healthy
   * (borrowing, withdrawing). Every reason it can't, in words.
   */
  private async ready(agentId: string, p: Prepared): Promise<Ready> {
    const { kind, token, reserve } = p;
    const { chain } = p.wallet;
    const problems: string[] = [];
    const state = stateOf(reserve);
    const opening = kind === 'supply' || kind === 'borrow';
    if (state && (opening || state !== 'frozen'))
      problems.push(
        `Aave's ${token.symbol} market on ${chain.name} is ${state}${state === 'frozen' ? `: it takes no new ${kind === 'supply' ? 'supplies' : 'loans'}` : ''}.`,
      );
    if (kind === 'borrow' && !reserve.borrowingEnabled)
      problems.push(
        `${token.symbol} can't be borrowed on Aave on ${chain.name}.`,
      );
    const held = await p.wallet.balances([token, p.aToken, p.debtToken]);
    const of = (t: Token) => held[t.address.toLowerCase()] ?? 0n;
    const has = of(token);
    const supplied = of(p.aToken);
    const owed = of(p.debtToken);
    const units = p.all ? (kind === 'repay' ? owed : supplied) : p.amount!;
    const where = `on ${chain.name}`;
    if (kind === 'supply' && has < units)
      problems.push(`The wallet has only ${amount(has, token)} ${where}.`);
    if (kind === 'withdraw' && supplied === 0n)
      problems.push(`The wallet has no ${token.symbol} in Aave ${where}.`);
    else if (kind === 'withdraw' && supplied < units)
      problems.push(
        `The wallet has only ${amount(supplied, token)} in Aave ${where}.`,
      );
    if (kind === 'repay' && owed === 0n)
      problems.push(`The wallet owes no ${token.symbol} to Aave ${where}.`);
    else if (kind === 'repay' && owed < units)
      problems.push(
        `The wallet owes only ${amount(owed, token)} ${where}: repay that, or "all".`,
      );
    else if (kind === 'repay' && has < units)
      problems.push(
        `The wallet has only ${amount(has, token)} ${where}, and this needs ${amount(units, token)}.`,
      );
    const wallet = await p.wallet.ready(agentId, {
      ...(kind !== 'withdraw' && { spends: { token, units } }),
      tokens: [token],
      contracts: [{ to: p.aave.pool, signature: SIGNATURE[kind] }],
      addable: true,
    });
    problems.push(...wallet.problems);
    const health =
      units > 0n ? await this.health(p, units, problems) : undefined;
    return {
      problems,
      needsKey: wallet.needsKey,
      addToken: wallet.addToken,
      has,
      supplied,
      owed,
      units,
      health,
    };
  }

  /**
   * The loan's health factor now and after this, when there's a loan
   * either side. A borrow over what the collateral allows, or a borrow or
   * withdrawal that leaves it under MIN_HEALTH_FACTOR, is a problem.
   * Worked out from Aave's own position and oracle price, as Aave does.
   */
  private async health(p: Prepared, units: bigint, problems: string[]) {
    const [account, price] = await Promise.all([
      this.chain.account(p.wallet.client, p.aave, p.wallet.address),
      this.chain.price(p.wallet.client, p.aave, p.token.address),
    ]);
    // In the base currency (US dollars, 8 decimals).
    const value = (units * price) / 10n ** BigInt(p.token.decimals);
    const itsWeight = (value * p.reserve.liquidationThreshold) / BPS;
    let collateral = (account.collateral * account.liquidationThreshold) / BPS;
    let debt = account.debt;
    if (p.kind === 'borrow') debt += value;
    if (p.kind === 'repay') debt = debt > value ? debt - value : 0n;
    if (p.kind === 'supply') collateral += itsWeight;
    if (p.kind === 'withdraw')
      collateral = collateral > itsWeight ? collateral - itsWeight : 0n;
    const after = debt === 0n ? Infinity : Number(collateral) / Number(debt);
    if (p.kind === 'borrow' && value > account.availableBorrows)
      problems.push(
        `The wallet can borrow only about ${usd(account.availableBorrows)} more on Aave on ${p.wallet.chain.name}${account.collateral === 0n ? ': nothing it has supplied counts as collateral' : ''}. Supplying a token that counts as collateral raises it: see aave_list_markets.`,
      );
    else if (
      (p.kind === 'borrow' || p.kind === 'withdraw') &&
      after < MIN_HEALTH_FACTOR
    )
      problems.push(
        `That would leave the loan's health factor at ${healthText(after)}, and Aave liquidates below 1: it must stay at least ${MIN_HEALTH_FACTOR}. ${p.kind === 'borrow' ? 'Borrow less, or supply more first.' : 'Withdraw less, or repay some first.'}`,
      );
    if (account.debt === 0n && debt === 0n) return undefined;
    return {
      now: healthText(healthNow(account)),
      after: healthText(after),
      ...(after < RISKY_HEALTH && { risky: true as const }),
    };
  }

  /** The user's wallet on a network where Aave runs, and Aave there. */
  private async network(userId: string, chainKey: string, wanted?: WalletKind) {
    const wallet = await this.wallets.pick(userId, chainKey, AAVE_DAPP, wanted);
    return { wallet, aave: AAVE[wallet.chain.key]! };
  }

  /** The wallet's tokens with this symbol or address (none: refused). */
  private async tokens(wallet: DappWallet, wanted: string): Promise<Token[]> {
    const w = wanted.trim().toLowerCase();
    const found = wallet.known.filter(
      (t) => t.symbol.toLowerCase() === w || t.address.toLowerCase() === w,
    );
    if (found.length) return found;
    // Any token by its contract address (Altana: approving adds it to the wallet's).
    if (isAddress(wanted.trim(), { strict: false }))
      return [await wallet.tokenInfo(getAddress(wanted.trim()))];
    throw new ToolInputError(
      `"${wanted}" isn't one of the wallet's tokens on ${wallet.chain.name}: use ${wallet.known.map((t) => t.symbol).join(', ')}, or any token by its contract address.`,
    );
  }
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** The token's aToken, as a token: same decimals. */
const aTokenOf = (token: Token, reserve: AaveReserve): Token => ({
  symbol: `a${token.symbol}`,
  address: reserve.aToken,
  decimals: token.decimals,
});

/** The token's variable debt token, as a token: same decimals. */
const debtTokenOf = (token: Token, reserve: AaveReserve): Token => ({
  symbol: `debt${token.symbol}`,
  address: reserve.debtToken,
  decimals: token.decimals,
});

/** "12.5 USDC": to 6 significant digits, cut (never more than it is). */
const amount = (units: bigint, token: Token) =>
  `${significant(units, token.decimals, 6)} ${token.symbol}`;

/** Aave's base currency (US dollars, 8 decimals): "$1234.56". */
const usd = (base: bigint) => `$${significant(base, 8, 8)}`;

/** The position's health factor now: infinite with no loan. */
const healthNow = (account: AaveAccount) =>
  account.debt === 0n ? Infinity : Number(account.healthFactor) / 1e18;

/** "1.84", "No loan", or "Over 100". */
function healthText(factor: number) {
  if (!Number.isFinite(factor)) return 'No loan';
  if (factor >= 100) return 'Over 100';
  return (Math.floor(factor * 100) / 100).toFixed(2);
}

/** Aave's yearly rate (ray), compounded each second, as a percent: "3.12%". */
function apy(rate: bigint): string {
  const r = Number(rate) / 1e27;
  const yearly = Math.expm1(SECONDS_A_YEAR * Math.log1p(r / SECONDS_A_YEAR));
  return `${(yearly * 100).toFixed(2)}%`;
}

/** Why a market isn't open, if it isn't. */
function stateOf(reserve: AaveReserve): string | undefined {
  if (!reserve.active) return 'closed';
  if (reserve.paused) return 'paused';
  if (reserve.frozen) return 'frozen';
  return undefined;
}
