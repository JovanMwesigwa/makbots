import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { SerializedSession } from '@altananetwork/sdk';
import { getAddress, isAddress, type Address, type Hex } from 'viem';
import { SecretsService } from '../../common/secrets/secrets.service.js';
import { WalletSessionStatus } from '../../generated/prisma/enums.js';
import type { WalletSession } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { fromUnits, parseUnits, significant, unitsDown } from '../amounts.js';
import { NotConnectedError } from '../connections/connections.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { ToolInputError } from '../integration-tools.js';
import { SpendingService } from '../spending/spending.service.js';
import { AltanaChain } from './altana.chain.js';
import { EXACT_INPUT_SINGLE, UNISWAP } from '../uniswap/uniswap-network.js';
import { AAVE, BORROW, REPAY, SUPPLY, WITHDRAW } from '../aave/aave-network.js';
import {
  DEPOSIT_ERC20,
  RELAY_APPROVAL_PROXY,
  RELAY_DEPOSITORY,
  TRANSFER_AND_MULTICALL,
  relayOrigin,
} from '../relay/relay-network.js';
import {
  EXECUTE,
  EXECUTE_BATCH,
  FILL,
  TEXTILE,
} from '../textile/textile-network.js';
import {
  ALTANA_CHAINS,
  isAvailable,
  BUILTIN_ASSETS,
  CHAIN_FAMILIES,
  IDENTITY_REGISTRY,
  SESSION_DAYS,
  agentPage,
  chainNamed,
  isNative,
  nativeToken,
  type AltanaChainInfo,
  type BuiltinAsset,
  type Token,
} from './altana-network.js';
import {
  enabledChains,
  newSettings,
  settingsOf,
  tokenToAdd,
  tokensOn,
  capOf,
  cappedSymbols,
  type AltanaSettings,
  type TokenToAdd,
} from './altana-settings.js';

type ChainKey = AltanaChainInfo['key'];

/** A payment an agent asks to make: on which network, which token, how much, to whom. */
export type Payment = {
  chain: string;
  token: string;
  amount: string;
  to: Address;
};

/** What the user's approval card shows for a payment (the approval's input). */
export interface PaymentCheckout {
  /** The wallet integration it's paid from (the card shows its name and logo). */
  walletApp: string;
  chain: { key: string; name: string; family: string; mainnet: boolean };
  /** The wallet it's paid from. */
  wallet: string;
  token: { symbol: string; amount: string };
  to: string;
  /** What the wallet keeps of the token after it. */
  balanceAfter: string;
  networkFee?: string;
  spendingLimit?: string;
  /** Approving also sets up the wallet's key with the passkey (none yet, or renewed). */
  needsKey?: 'new' | 'renew';
  /** A token not added to the wallet yet: approving adds it first. */
  addToken?: TokenToAdd;
}

/** Gas for a token transfer through the wallet (the transfer and the wallet's batch). */
const TRANSFER_GAS = 215_000n;

/** The wallet's key, as the app shows it (never its secret). */
export interface WalletKeyInfo {
  id: string;
  status: 'pending' | 'active';
  /** Where it may move what: "USDC, USDT on Celo Sepolia". */
  covers: { chain: string; tokens: string[] }[];
  expiresAt: Date;
  publicKey: string;
}

/**
 * Whether the wallet's key needs the passkey: none yet ("new"), or one
 * that has expired or doesn't cover what agents may now use ("renew").
 */
export interface WalletKeyState {
  key: WalletKeyInfo | null;
  needs: 'new' | 'renew' | null;
  /** Why it needs renewing, in words. */
  why?: string;
}

/** What the browser grants with the passkey, network by network: exactly this, or agents' payments fail. */
export interface KeyToGrant {
  id: string;
  keyAddress: string;
  publicKey: string;
  sessions: { chainId: number; session: SerializedSession }[];
}

/** What a session holds (WalletSession.session), per chain: what was granted, and its tokens. */
type Granted = Partial<
  Record<ChainKey, { session: SerializedSession; tokens: Token[] }>
>;

/**
 * The user's Altana wallet in makbots: the passkey wallet they made in
 * their browser, which chains and tokens their agents may use, and the
 * wallet's key, which every agent acts through. The key is made here and
 * kept encrypted; the user grants it on-chain with their passkey once, on
 * each network they've turned on (the tokens it may move, the apps' calls,
 * an expiry). What each agent may do is its grants, and its spending limit
 * (SpendingService), checked before each payment, swap or loan. A key that
 * no longer covers the settings is renewed beside the current one, which is
 * retired once the new one is granted: no revoking, no gap.
 */
@Injectable()
export class AltanaWallets {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretsService,
    private readonly grants: GrantsService,
    private readonly chain: AltanaChain,
    private readonly spending: SpendingService,
  ) {}

  /**
   * Stores the wallet the user made, and the chains it was made on. A
   * different wallet than before starts over: its agents' sessions go.
   */
  async connect(
    userId: string,
    address: string,
    chains?: string[],
    enabled?: string[],
  ) {
    const wallet = getAddress(address);
    const existing = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider: 'altana' } },
      select: { id: true, accountEmail: true, settings: true },
    });
    const same = existing?.accountEmail === wallet;
    const made = (chains ?? []).filter((c): c is ChainKey => !!chainNamed(c));
    const settings =
      same || made.length === 0
        ? settingsOf(existing?.settings)
        : newSettings(
            made,
            enabled?.filter((c): c is ChainKey => !!chainNamed(c)),
          );
    const data = {
      accountEmail: wallet,
      externalId: wallet,
      scopes: [],
      settings: settings as object,
      encryptedRefreshToken: null,
      encryptedAccessToken: null,
      accessTokenExpiresAt: null,
    };
    await this.prisma.$transaction(async (tx) => {
      if (existing && !same)
        await tx.walletSession.deleteMany({
          where: { connectionId: existing.id },
        });
      await tx.connection.upsert({
        where: { userId_provider: { userId, provider: 'altana' } },
        create: { userId, provider: 'altana', ...data },
        update: data,
      });
    });
    return { address: wallet, settings: view(settings) };
  }

  /** The chains and tokens agents may use, as the app shows them. */
  async settings(userId: string) {
    return view(settingsOf((await this.connection(userId)).settings));
  }

  /** Where the wallet is listed as an agent (ERC-8004), on each of its networks that has a registry. */
  async identity(userId: string) {
    const connection = await this.connection(userId);
    return identityView(
      connection.accountEmail as Address,
      settingsOf(connection.settings),
    );
  }

  /**
   * The passkey registered the wallet as an agent on a network: kept, once
   * the registry says the wallet owns it.
   */
  async identityRegistered(
    userId: string,
    chainKey: string,
    agentId: string,
    transactionHash?: string,
  ) {
    const connection = await this.connection(userId);
    const current = settingsOf(connection.settings);
    const wallet = connection.accountEmail as Address;
    const chain = chainNamed(chainKey);
    const registry = chain && IDENTITY_REGISTRY[chain.key];
    if (!chain || !registry || !current.walletChains.includes(chain.key))
      throw new BadRequestException(
        "This wallet can't be registered as an agent on that network.",
      );
    const owner = await this.chain.agentOwner(chain, registry, BigInt(agentId));
    if (owner?.toLowerCase() !== wallet.toLowerCase())
      throw new BadRequestException(
        `Agent ${agentId} on ${chain.name} isn't this wallet's.`,
      );
    const settings: AltanaSettings = {
      ...current,
      identities: {
        ...current.identities,
        [chain.key]: { agentId, ...(transactionHash && { transactionHash }) },
      },
    };
    await this.save(connection.id, settings);
    return identityView(wallet, settings);
  }

  /** Turns chains and built-in tokens on or off. Agents already sending keep what they were granted. */
  async updateSettings(userId: string, chains: string[], assets: string[]) {
    const connection = await this.connection(userId);
    const current = settingsOf(connection.settings);
    const off = chains.filter(
      (c) => !current.walletChains.includes(c as ChainKey),
    );
    if (off.length)
      throw new BadRequestException(
        "This wallet wasn't made on that chain. Make a new wallet to use it.",
      );
    if (ALTANA_CHAINS.some((c) => chains.includes(c.key) && !isAvailable(c)))
      throw new BadRequestException("That chain isn't available yet.");
    const families = ALTANA_CHAINS.filter((c) => chains.includes(c.key)).map(
      (c) => c.family,
    );
    if (new Set(families).size < families.length)
      throw new BadRequestException(
        'Pick testnet or mainnet for each chain, not both.',
      );
    return this.save(connection.id, {
      ...current,
      chains: ALTANA_CHAINS.map((c) => c.key).filter((k) => chains.includes(k)),
      assets: BUILTIN_ASSETS.filter((a) => assets.includes(a)),
    });
  }

  /**
   * The most the wallet's key may spend in a day: of each token (by
   * symbol), and of any other. The key needs the passkey again to carry them.
   */
  async setCaps(
    userId: string,
    dailyCap: string,
    caps: { symbol: string; dailyCap: string }[],
  ) {
    if (
      [dailyCap, ...caps.map((c) => c.dailyCap)].some((c) => !(Number(c) > 0))
    )
      throw new BadRequestException('A daily cap must be above 0.');
    const connection = await this.connection(userId);
    return this.save(connection.id, {
      ...settingsOf(connection.settings),
      dailyCap,
      caps: Object.fromEntries(
        caps.map((c) => [c.symbol.trim().toUpperCase(), c.dailyCap]),
      ),
    });
  }

  /** Adds a token of the user's own by its contract address, read from the chain. */
  async addToken(userId: string, chainKey: string, address: string) {
    const connection = await this.connection(userId);
    const current = settingsOf(connection.settings);
    const chain = chainNamed(chainKey);
    if (!chain || !current.walletChains.includes(chain.key))
      throw new BadRequestException("This wallet isn't on that chain.");
    const token = getAddress(address);
    const known = [
      ...Object.values(chain.tokens),
      ...current.customTokens.filter((t) => t.chain === chain.key),
    ];
    if (known.some((t) => t.address.toLowerCase() === token.toLowerCase()))
      throw new ConflictException(`That token is already on ${chain.name}.`);
    let info: Token;
    try {
      info = await this.chain.tokenInfo(chain, token);
    } catch (error) {
      if (error instanceof ToolInputError)
        throw new BadRequestException(error.message);
      throw error;
    }
    return this.save(connection.id, {
      ...current,
      customTokens: [...current.customTokens, { ...info, chain: chain.key }],
    });
  }

  async removeToken(userId: string, chainKey: string, address: string) {
    const connection = await this.connection(userId);
    const current = settingsOf(connection.settings);
    return this.save(connection.id, {
      ...current,
      customTokens: current.customTokens.filter(
        (t) =>
          !(
            t.chain === chainKey &&
            t.address.toLowerCase() === address.toLowerCase()
          ),
      ),
    });
  }

  /** The wallet's key, and whether it needs the passkey (none, expired, or out of date). */
  async keyState(userId: string): Promise<WalletKeyState> {
    const connection = await this.connection(userId);
    const key = await this.activeKey(connection.id);
    if (!key) return { key: null, needs: 'new' };
    const why = outdated(
      key,
      settingsOf(connection.settings),
      connection.accountEmail as Address,
    );
    return { key: info(key), needs: why ? 'renew' : null, ...(why && { why }) };
  }

  /**
   * A new key for the wallet, to grant with the passkey on each network
   * agents may use: transfers of the tokens turned on there, the apps'
   * calls, and sending the network's own coin (its fees too). The
   * current key keeps working until this one is granted.
   */
  async startKey(userId: string): Promise<KeyToGrant> {
    const connection = await this.connection(userId);
    const settings = settingsOf(connection.settings);
    const key = this.chain.newSessionKey();
    const expiry = Math.floor(Date.now() / 1000) + SESSION_DAYS * 24 * 60 * 60;
    const granted = planKey(
      settings,
      connection.accountEmail as Address,
      key.publicKey,
      expiry,
    );
    if (Object.keys(granted).length === 0)
      throw new BadRequestException(
        'Turn on a chain and a token for agents first.',
      );
    const row = await this.prisma.$transaction(async (tx) => {
      // One waiting at a time: an earlier one was never granted.
      await tx.walletSession.updateMany({
        where: {
          connectionId: connection.id,
          status: WalletSessionStatus.PENDING,
        },
        data: { status: WalletSessionStatus.REVOKED, encryptedKey: null },
      });
      return tx.walletSession.create({
        data: {
          connectionId: connection.id,
          keyAddress: key.address,
          publicKey: key.publicKey,
          encryptedKey: this.secrets.encrypt(key.privateKey),
          session: granted as object,
          expiresAt: new Date(expiry * 1000),
        },
      });
    });
    return {
      id: row.id,
      keyAddress: key.address,
      publicKey: key.publicKey,
      sessions: Object.entries(granted).map(([chain, g]) => ({
        chainId: chainNamed(chain)!.chainId,
        session: g.session,
      })),
    };
  }

  /**
   * The passkey granted it on-chain: agents act with it from now on. The
   * key it replaces is retired (its secret destroyed: it can't sign again).
   */
  async keyGranted(
    userId: string,
    id: string,
    transactionHash?: string,
    chainIds?: number[],
  ): Promise<WalletKeyInfo> {
    const row = await this.keyOf(userId, id);
    if (row.status === WalletSessionStatus.REVOKED)
      throw new ConflictException('That key was replaced. Start again.');
    // Only the networks the passkey granted it on: elsewhere it can't sign.
    const session = chainIds
      ? Object.fromEntries(
          Object.entries(grantedOf(row.session)).filter(([chain]) =>
            chainIds.includes(chainNamed(chain)?.chainId ?? -1),
          ),
        )
      : undefined;
    if (session && Object.keys(session).length === 0)
      throw new BadRequestException("It wasn't granted on any network.");
    const updated = await this.prisma.$transaction(async (tx) => {
      await tx.walletSession.updateMany({
        where: {
          connectionId: row.connectionId,
          id: { not: id },
          status: { not: WalletSessionStatus.REVOKED },
        },
        data: { status: WalletSessionStatus.REVOKED, encryptedKey: null },
      });
      return tx.walletSession.update({
        where: { id },
        data: {
          status: WalletSessionStatus.ACTIVE,
          grantTx: transactionHash ?? row.grantTx,
          ...(session ? { session: session as object } : {}),
        },
      });
    });
    return info(updated);
  }

  /** Never granted (the passkey was cancelled, or it failed), or revoked on-chain: its secret is destroyed. */
  async keyRevoked(userId: string, id: string): Promise<void> {
    await this.keyOf(userId, id);
    await this.prisma.walletSession.update({
      where: { id },
      data: { status: WalletSessionStatus.REVOKED, encryptedKey: null },
    });
  }

  /**
   * The wallet as the agent sees it: its address, what it holds on each
   * chain agents may use, and what this agent may send where.
   */
  /**
   * What the wallet holds on each chain turned on, and what the agent may
   * send. `lookup`: token contracts not added to the app (an Aave test
   * token, say), read where they exist and listed apart.
   */
  async balance(userId: string, agentId: string, lookup: Address[] = []) {
    const connection = await this.connection(userId);
    const wallet = connection.accountEmail as Address;
    const settings = settingsOf(connection.settings);
    const key = await this.activeKey(connection.id);
    const maySend = await this.grants.allows(userId, agentId, 'altana_send');
    const granted = key && maySend ? grantedOf(key.session) : {};
    /** The looked-up addresses found as a token somewhere. */
    const looked = new Set<string>();
    const chains = await Promise.all(
      enabledChains(settings).map(async (chain) => {
        const tokens = tokensOn(settings, chain);
        const known = new Set(tokens.map((t) => t.address.toLowerCase()));
        // Not a token on this chain: skipped here (it may be on another).
        const others = (
          await Promise.all(
            lookup
              .filter((a) => !known.has(a.toLowerCase()))
              .map((a) => this.chain.tokenInfo(chain, a).catch(() => null)),
          )
        ).filter((t) => t !== null);
        const found = await this.chain.balances(chain, wallet, [
          ...tokens,
          ...others,
        ]);
        others.forEach((t) => looked.add(t.address.toLowerCase()));
        tokens
          .filter((t) =>
            lookup.some((a) => a.toLowerCase() === t.address.toLowerCase()),
          )
          .forEach((t) => looked.add(t.address.toLowerCase()));
        return {
          chain: chain.key,
          name: chain.name,
          network: chain.mainnet ? 'mainnet: real money' : 'testnet',
          balances: {
            [chain.native.symbol]: fromUnits(
              found.native,
              chain.native.decimals,
            ),
            ...Object.fromEntries(
              tokens.map((t) => [
                t.symbol,
                fromUnits(
                  found.tokens[t.address.toLowerCase()] ?? 0n,
                  t.decimals,
                ),
              ]),
            ),
          },
          ...(others.length > 0 && {
            notAddedToTheApp: others.map((t) => ({
              address: t.address,
              symbol: t.symbol,
              balance: fromUnits(
                found.tokens[t.address.toLowerCase()] ?? 0n,
                t.decimals,
              ),
            })),
          }),
          // The network's coin too, once the key covers it.
          youMaySend: granted[chain.key]
            ? [
                ...(canSendNativeWith(granted[chain.key]!.session)
                  ? [chain.native.symbol]
                  : []),
                ...granted[chain.key]!.tokens.map((t) => t.symbol),
              ]
            : [],
          testFunds: chain.testFunds,
        };
      }),
    );
    const missing = lookup.filter((a) => !looked.has(a.toLowerCase()));
    return {
      address: wallet,
      chains,
      ...(missing.length > 0 && {
        notFound: `No token at ${missing.join(', ')} on the networks turned on (${chains.map((c) => c.name).join(', ')}).`,
      }),
      ...(!key
        ? {
            note: "Nobody can spend from it yet: the user sets up the wallet's key once, with their passkey (show them altana_show_limits).",
          }
        : !maySend && {
            note: 'You may not send from it: the user can allow it (show them altana_show_limits).',
          }),
      yourSpendingLimit: limitText(
        await this.spending.limitOf(userId, agentId, 'altana'),
      ),
      walletDailyCaps: `${cappedSymbols(settings)
        .map((symbol) => `${capOf(settings, symbol)} ${symbol}`)
        .join(
          ', ',
        )} a day (UTC), the network's coin with fees; ${settings.dailyCap} of any other token. The wallet refuses more.`,
    };
  }

  /**
   * Where to deposit into the wallet, as the card in the chat shows it (a
   * QR code of the address, to copy or scan): on one network, maybe for one
   * token (by symbol or contract address), or any network agents use.
   */
  async deposit(userId: string, input: { chain?: string; token?: string }) {
    const connection = await this.connection(userId);
    const wallet = connection.accountEmail as Address;
    const settings = settingsOf(connection.settings);
    // Only where the wallet was made: the same address elsewhere isn't it.
    const on = enabledChains(settings).filter((c) =>
      settings.walletChains.includes(c.key),
    );
    const network = (c: AltanaChainInfo) => ({
      key: c.key,
      name: c.name,
      family: c.family,
      mainnet: c.mainnet,
    });
    const chain = input.chain ? chainNamed(input.chain) : undefined;
    if (input.chain && (!chain || !on.includes(chain)))
      throw new ToolInputError(
        `The wallet takes deposits on: ${on.map((c) => `${c.key} (${c.name})`).join(', ') || 'no network yet: the user turns one on in the Altana app'}.`,
      );
    const token =
      chain && input.token?.trim()
        ? await this.sendable(chain, settings, input.token).catch(() => {
            throw new ToolInputError(
              `"${input.token}" isn't a token on ${chain.name}: use ${
                tokensOn(settings, chain)
                  .map((t) => t.symbol)
                  .join(', ') || 'a token contract address'
              }.`,
            );
          })
        : undefined;
    return {
      shown:
        "The deposit card is in the chat now: the wallet's address as a QR code, to copy or scan. Don't repeat the address.",
      walletApp: 'altana',
      address: wallet,
      ...(chain ? { chain: network(chain) } : { networks: on.map(network) }),
      ...(token && { token: { symbol: token.symbol, address: token.address } }),
      ...(chain &&
        !chain.mainnet &&
        chain.testFunds && {
          testFunds: chain.testFunds,
        }),
    };
  }

  /** The agent's limits, as the card in the chat shows them (the card reads them live). */
  async limits(userId: string, agentId: string) {
    const connection = await this.connection(userId);
    const key = await this.activeKey(connection.id);
    return {
      shown:
        'The card with your limits is in the chat now: the user can change them there.',
      canSpend:
        !!key && (await this.grants.allows(userId, agentId, 'altana_send')),
      spendingLimit: limitText(
        await this.spending.limitOf(userId, agentId, 'altana'),
      ),
    };
  }

  /**
   * A payment to approve: every check a send makes (refused in words if it
   * can't be made, nothing sent), and what the user's card shows. With no
   * key yet, one that doesn't cover the token, or a token not added to the
   * wallet (named by its contract address), approving sets it up with the
   * passkey: adding the token first.
   */
  async reviewSend(userId: string, agentId: string, payment: Payment) {
    const connection = await this.connection(userId);
    const wallet = connection.accountEmail as Address;
    const settings = settingsOf(connection.settings);
    const chain = chainNamed(payment.chain);
    const on = enabledChains(settings);
    if (!chain || !on.includes(chain))
      throw new ToolInputError(
        `You can send on: ${on.map((c) => `${c.key} (${c.name})`).join(', ') || 'no chain yet'}.`,
      );
    if (payment.to.toLowerCase() === wallet.toLowerCase())
      throw new ToolInputError("That's the wallet's own address.");
    let needsKey: 'new' | 'renew' | undefined;
    const key = await this.keyFor(userId, chain.key).catch(
      async (error: unknown) => {
        if (!(error instanceof ToolInputError)) throw error;
        needsKey = (await this.hasKey(userId)) ? 'renew' : 'new';
        return undefined;
      },
    );
    const token = await this.sendable(chain, settings, payment.token);
    const native = isNative(token);
    const addToken = native ? undefined : tokenToAdd(settings, chain, token);
    // Added after the key was made, or being added now (or the network's
    // coin, with a key from before it could be sent): renewing covers it.
    if (
      key &&
      (addToken ||
        (native
          ? !key.canSendNative()
          : !key.tokens.some(
              (t) => t.address.toLowerCase() === token.address.toLowerCase(),
            )))
    )
      needsKey = 'renew';
    const units = parseUnits(payment.amount, token.decimals);
    if (units === 0n) throw new ToolInputError('The amount must be above 0.');
    // The agent's spending limit first: over it, nothing is sent.
    await this.spending.check(userId, agentId, 'altana', token, units);
    const [held, gasPrice, limit] = await Promise.all([
      this.chain.balances(chain, wallet, native ? [] : [token]),
      this.chain.gasPrice(chain).catch(() => undefined),
      this.spending.limitOf(userId, agentId, 'altana'),
    ]);
    const has = native
      ? held.native
      : (held.tokens[token.address.toLowerCase()] ?? 0n);
    if (has < units)
      throw new ToolInputError(
        `The wallet has only ${fromUnits(has, token.decimals)} ${token.symbol} on ${chain.name}. Nothing was sent.`,
      );
    const checkout: PaymentCheckout = {
      walletApp: 'altana',
      chain: {
        key: chain.key,
        name: chain.name,
        family: chain.family,
        mainnet: chain.mainnet,
      },
      wallet,
      token: {
        symbol: token.symbol,
        amount: fromUnits(units, token.decimals),
      },
      to: payment.to,
      balanceAfter: `${fromUnits(has - units, token.decimals)} ${token.symbol}`,
      ...(gasPrice !== undefined && {
        networkFee: `about ${significant(TRANSFER_GAS * gasPrice, chain.native.decimals)} ${chain.native.symbol}`,
      }),
      ...(limit && { spendingLimit: `${limit} a payment` }),
      ...(needsKey && { needsKey }),
      ...(addToken && { addToken }),
    };
    return {
      input: { payment, checkout },
      title: `Send ${checkout.token.amount} ${token.symbol}`,
      detail: [
        `Send: ${checkout.token.amount} ${token.symbol}`,
        `To: ${payment.to}`,
        `On: ${chain.name}`,
      ].join('\n'),
    };
  }

  /**
   * A token to send on a network: one of the wallet's by symbol or
   * address, or any token contract by its address (approving adds it).
   */
  async sendable(
    chain: AltanaChainInfo,
    settings: AltanaSettings,
    wanted: string,
  ): Promise<Token> {
    const w = wanted.trim().toLowerCase();
    const tokens = tokensOn(settings, chain);
    const found = tokens.find(
      (t) => t.symbol.toLowerCase() === w || t.address.toLowerCase() === w,
    );
    if (found) return found;
    // The network's own coin, by its symbol.
    if (w === chain.native.symbol.toLowerCase()) return nativeToken(chain);
    if (isAddress(wanted.trim(), { strict: false }))
      return this.chain.tokenInfo(chain, getAddress(wanted.trim()));
    throw new ToolInputError(
      `On ${chain.name} you can send: ${[chain.native.symbol, ...tokens.map((t) => t.symbol)].join(', ')}, or any token by its contract address.`,
    );
  }

  /** The checks before a payment: a key there, a token it may send, an amount within its limit. */
  private async checkSend(userId: string, agentId: string, payment: Payment) {
    const key = await this.keyFor(userId, payment.chain);
    if (payment.to.toLowerCase() === key.wallet.toLowerCase())
      throw new ToolInputError("That's the wallet's own address.");
    const token = key.token(payment.token, 'send');
    const units = parseUnits(payment.amount, token.decimals);
    if (units === 0n) throw new ToolInputError('The amount must be above 0.');
    // The agent's spending limit first: over it, nothing is sent.
    await this.spending.check(userId, agentId, 'altana', token, units);
    return { chain: key.chain, token, units, key };
  }

  /** Pays with the wallet's key, within its spending limit. */
  async send(userId: string, agentId: string, payment: Payment) {
    const { chain, token, units, key } = await this.checkSend(
      userId,
      agentId,
      payment,
    );
    const result = isNative(token)
      ? await this.chain.sendNative(
          chain,
          key.session,
          key.privateKey,
          payment.to,
          units,
        )
      : await this.chain.sendToken(
          chain,
          key.session,
          key.privateKey,
          token,
          payment.to,
          units,
        );
    return {
      amount: `${fromUnits(units, token.decimals)} ${token.symbol}`,
      to: payment.to,
      chain: chain.name,
      ...(result.transactionHash && {
        link: `${chain.explorer}/tx/${result.transactionHash}`,
      }),
      ...(result.status === 'PENDING' && {
        note: 'Sent, still being confirmed.',
      }),
    };
  }

  /**
   * The wallet's key on a network, to pay or trade with: the wallet, the
   * session granted there, its secret, and the tokens it may move (`token`
   * finds one by symbol or address). Refused in words for the agent: not
   * set up yet, expired, or not on that network. Whether this agent may use
   * it is its grants, checked before.
   */
  async keyFor(userId: string, chainKey: string) {
    const connection = await this.connection(userId);
    const session = await this.activeKey(connection.id);
    if (!session)
      throw new ToolInputError(
        'Nobody can spend from this wallet yet: the user sets up its key once, with their passkey. Show them altana_show_limits.',
      );
    if (session.expiresAt <= new Date())
      throw new ToolInputError(
        "The wallet's key has expired: the user renews it with their passkey. Show them altana_show_limits.",
      );
    const granted = grantedOf(session.session);
    const chain = chainNamed(chainKey);
    const onChain = chain && granted[chain.key];
    if (!chain || !onChain)
      throw new ToolInputError(
        `You can spend on: ${names(granted)}. Name one of those chains.`,
      );
    return {
      wallet: connection.accountEmail as Address,
      chain,
      session: onChain.session,
      tokens: onChain.tokens,
      privateKey: this.secrets.decrypt(session.encryptedKey!) as Hex,
      /** Whether the key may call this contract (a key made before an app was added can't). */
      canCall(to: string, signature?: string): boolean {
        const { permissions } = onChain.session as {
          permissions?: { calls?: { to?: string; signature?: string }[] };
        };
        return (permissions?.calls ?? []).some(
          (c) =>
            c.to?.toLowerCase() === to.toLowerCase() &&
            (!signature || c.signature === signature),
        );
      },
      /** Whether the key may send the network's own coin (a key made before it could can't). */
      canSendNative: () => canSendNativeWith(onChain.session),
      token(wanted: string, what: 'send' | 'sell'): Token {
        const w = wanted.trim().toLowerCase();
        if (what === 'send' && w === chain.native.symbol.toLowerCase()) {
          if (!this.canSendNative())
            throw new ToolInputError(
              `The wallet's key was set up before agents could send ${chain.native.symbol}: the user renews it with their passkey. Show them altana_show_limits.`,
            );
          return nativeToken(chain);
        }
        const found = onChain.tokens.find(
          (t) => t.symbol.toLowerCase() === w || t.address.toLowerCase() === w,
        );
        if (!found)
          throw new ToolInputError(
            `On ${chain.name} you can ${what}: ${onChain.tokens.map((t) => t.symbol).join(', ')}.`,
          );
        return found;
      },
    };
  }

  /** Whether the wallet has a key (granted, maybe expired or out of date). */
  async hasKey(userId: string): Promise<boolean> {
    const connection = await this.connection(userId);
    return !!(await this.activeKey(connection.id));
  }

  /** The wallet's address and settings, for reading prices and balances. */
  async walletOf(userId: string) {
    const connection = await this.connection(userId);
    return {
      wallet: connection.accountEmail as Address,
      settings: settingsOf(connection.settings),
    };
  }

  private async save(connectionId: string, settings: AltanaSettings) {
    await this.prisma.connection.update({
      where: { id: connectionId },
      data: { settings: settings as object },
    });
    return view(settings);
  }

  private async connection(userId: string) {
    const connection = await this.prisma.connection.findUnique({
      where: { userId_provider: { userId, provider: 'altana' } },
      select: { id: true, accountEmail: true, settings: true },
    });
    if (!connection) throw new NotConnectedError('altana');
    return connection;
  }

  /** The wallet's key: the newest granted, whose secret is still here. */
  private activeKey(connectionId: string) {
    return this.prisma.walletSession.findFirst({
      where: {
        connectionId,
        status: WalletSessionStatus.ACTIVE,
        encryptedKey: { not: null },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  private async keyOf(userId: string, id: string) {
    const row = await this.prisma.walletSession.findFirst({
      where: { id, connection: { userId, provider: 'altana' } },
    });
    if (!row) throw new NotFoundException('Key not found');
    return row;
  }
}

/** The settings as the app shows them: each chain, whether it's on, and its tokens. */
function view(settings: AltanaSettings) {
  return {
    dailyCap: settings.dailyCap,
    /** Each token agents may use, with its daily cap. */
    caps: cappedSymbols(settings).map((symbol) => ({
      symbol,
      dailyCap: capOf(settings, symbol),
    })),
    chains: ALTANA_CHAINS.map((chain) => ({
      key: chain.key,
      family: chain.family,
      familyName: CHAIN_FAMILIES.find((f) => f.key === chain.family)!.name,
      mainnet: chain.mainnet,
      name: chain.name,
      native: chain.native.symbol,
      onWallet: settings.walletChains.includes(chain.key),
      enabled: settings.chains.includes(chain.key) && isAvailable(chain),
      /** Its chain isn't on Altana yet: can't be turned on. */
      soon: !isAvailable(chain),
      assets: BUILTIN_ASSETS.filter((a) => chain.tokens[a]),
    })),
    assets: BUILTIN_ASSETS.map((symbol: BuiltinAsset) => ({
      symbol,
      enabled: settings.assets.includes(symbol),
    })),
    customTokens: settings.customTokens.map((t) => ({
      chain: t.chain,
      chainName: chainNamed(t.chain)!.name,
      family: chainNamed(t.chain)!.family,
      mainnet: chainNamed(t.chain)!.mainnet,
      address: t.address,
      symbol: t.symbol,
    })),
  };
}

/** The wallet's agent identity on each of its networks with an ERC-8004 registry. */
function identityView(wallet: Address, settings: AltanaSettings) {
  return {
    wallet,
    networks: ALTANA_CHAINS.filter(
      (c) =>
        IDENTITY_REGISTRY[c.key] &&
        settings.walletChains.includes(c.key) &&
        isAvailable(c),
    ).map((chain) => {
      const agentId = settings.identities[chain.key]?.agentId ?? null;
      return {
        key: chain.key,
        family: chain.family,
        familyName: CHAIN_FAMILIES.find((f) => f.key === chain.family)!.name,
        mainnet: chain.mainnet,
        agentId,
        page: agentId ? agentPage(chain, agentId) : null,
      };
    }),
  };
}

/**
 * What a session was granted, per chain. Sessions from before there were
 * several chains hold one Celo session for USDC.
 */
function grantedOf(raw: unknown): Granted {
  if (raw && typeof raw === 'object' && 'walletAddress' in raw) {
    const celo = chainNamed('celo_sepolia')!;
    return {
      celo_sepolia: {
        session: raw as SerializedSession,
        tokens: [celo.tokens.USDC!],
      },
    };
  }
  return (raw ?? {}) as Granted;
}

/**
 * The call permission for sending the network's own coin: the account's
 * selector for a call with no data (EMPTY_CALLDATA_FN_SEL), to any address.
 */
const NATIVE_TRANSFER = '0xe0e0e0e0';

/** Whether a key may send the network's own coin (one made before it could can't). */
function canSendNativeWith(session: SerializedSession): boolean {
  const { permissions } = session as {
    permissions?: { calls?: { to?: string; signature?: string }[] };
  };
  return (permissions?.calls ?? []).some(
    (c) => !c.to && c.signature === NATIVE_TRANSFER,
  );
}

/** "2 a payment", or none. */
const limitText = (limit: string | null) =>
  limit ? `${limit} a payment` : 'None';

const names = (granted: Granted) =>
  ALTANA_CHAINS.filter((c) => granted[c.key])
    .map((c) => `${c.key} (${c.name})`)
    .join(', ') || 'nothing';

function info(row: WalletSession): WalletKeyInfo {
  return {
    id: row.id,
    status: row.status === WalletSessionStatus.ACTIVE ? 'active' : 'pending',
    covers: ALTANA_CHAINS.flatMap((chain) => {
      const g = grantedOf(row.session)[chain.key];
      return g
        ? [{ chain: chain.name, tokens: g.tokens.map((t) => t.symbol) }]
        : [];
    }),
    expiresAt: row.expiresAt,
    publicKey: row.publicKey,
  };
}

/**
 * What the wallet's key is granted on each network agents may use, for
 * these settings: transfers of the network's own coin and of the tokens
 * turned on there; where an app on the wallet runs, approving them (the
 * account counts an approval as spending and takes it back after the
 * batch) and that app's own calls; and the wallet's daily cap on the coin
 * and each token, which the account enforces (each agent's spending limit
 * a payment is checked before the key signs, and every payment is approved
 * by the user). Nothing else.
 */
function planKey(
  settings: AltanaSettings,
  wallet: Address,
  publicKey: Hex,
  expiry: number,
): Granted {
  const granted: Granted = {};
  for (const chain of enabledChains(settings)) {
    const tokens = tokensOn(settings, chain);
    if (tokens.length === 0) continue;
    const apps = appCalls(chain);
    granted[chain.key] = {
      tokens,
      session: {
        walletAddress: wallet,
        publicKey,
        permissions: {
          calls: [
            // The network's own coin, to any address.
            { signature: NATIVE_TRANSFER },
            ...tokens.map((t) => ({
              to: t.address,
              signature: 'transfer(address,uint256)',
            })),
            ...(apps.length
              ? tokens.map((t) => ({
                  to: t.address,
                  signature: 'approve(address,uint256)',
                }))
              : []),
            ...apps,
          ],
          // The daily cap, enforced by the wallet: on each token, and on
          // the network's coin (sent, and the relay's fees).
          spend: [
            ...tokens.map((t) => ({
              token: t.address,
              limit: unitsDown(
                capOf(settings, t.symbol),
                t.decimals,
              ).toString(),
              period: 'day' as const,
            })),
            {
              limit: unitsDown(
                capOf(settings, chain.native.symbol),
                chain.native.decimals,
              ).toString(),
              period: 'day' as const,
            },
          ],
        },
        expiry,
      },
    };
  }
  return granted;
}

/**
 * Why a key no longer covers the settings, in words: expired, or a network,
 * token or app's call agents may now use that it wasn't granted. None if it
 * covers them all.
 */
function outdated(
  key: WalletSession,
  settings: AltanaSettings,
  wallet: Address,
): string | undefined {
  if (key.expiresAt <= new Date()) return 'It has expired.';
  const has = grantedOf(key.session);
  const wants = planKey(settings, wallet, key.publicKey as Hex, 0);
  const callsOf = (g: Granted[ChainKey]) =>
    new Set(
      (
        (
          g?.session as {
            permissions?: { calls?: { to?: string; signature?: string }[] };
          }
        )?.permissions?.calls ?? []
      ).map((c) => `${c.to?.toLowerCase()} ${c.signature}`),
    );
  const missing = ALTANA_CHAINS.filter((chain) => {
    const want = wants[chain.key];
    if (!want) return false;
    const got = callsOf(has[chain.key]);
    return [...callsOf(want)].some((c) => !got.has(c));
  });
  if (missing.length === 0) {
    const capsOf = (g: Granted[ChainKey]) =>
      (
        (
          g?.session as {
            permissions?: {
              spend?: { token?: string; limit: string; period: string }[];
            };
          }
        )?.permissions?.spend ?? []
      )
        .map((c) => `${c.token?.toLowerCase()} ${c.limit} ${c.period}`)
        .sort()
        .join();
    const capChanged = ALTANA_CHAINS.some(
      (chain) =>
        wants[chain.key] && capsOf(wants[chain.key]) !== capsOf(has[chain.key]),
    );
    return capChanged ? "Its daily caps aren't the ones set now." : undefined;
  }
  return `It doesn't cover everything agents may now use on ${missing.map((c) => c.name).join(', ')}.`;
}

/**
 * What the apps on the wallet call on a network, for its key: Uniswap's
 * router (its one swap), Aave's Pool (supplying, withdrawing, borrowing
 * and repaying), Textile's settlement (a reactor settling signed orders,
 * or its vault executor), and Relay's depository (a bridge's deposit)
 * and approval proxy (a swap, checked and run first: relay-swap.service.ts).
 */
function appCalls(chain: AltanaChainInfo) {
  const uniswap = UNISWAP[chain.key];
  const aave = AAVE[chain.key];
  const textile = TEXTILE[chain.key];
  return [
    ...(uniswap ? [{ to: uniswap.router, signature: EXACT_INPUT_SINGLE }] : []),
    ...(aave
      ? [
          { to: aave.pool, signature: SUPPLY },
          { to: aave.pool, signature: WITHDRAW },
          { to: aave.pool, signature: BORROW },
          { to: aave.pool, signature: REPAY },
        ]
      : []),
    ...(textile
      ? [
          { to: textile.reactor, signature: EXECUTE },
          { to: textile.reactor, signature: EXECUTE_BATCH },
          ...(textile.vaultExecutor
            ? [{ to: textile.vaultExecutor, signature: FILL }]
            : []),
        ]
      : []),
    ...(relayOrigin(chain.key)
      ? [
          { to: RELAY_DEPOSITORY, signature: DEPOSIT_ERC20 },
          { to: RELAY_APPROVAL_PROXY, signature: TRANSFER_AND_MULTICALL },
        ]
      : []),
  ];
}
