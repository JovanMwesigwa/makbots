import { Injectable } from '@nestjs/common';
import {
  createPublicClient,
  getAddress,
  http,
  type Address,
  type Hex,
  type PublicClient,
} from 'viem';
import { significant } from '../amounts.js';
import { AltanaChain } from '../altana/altana.chain.js';
import {
  ALTANA_CHAINS,
  chainNamed,
  type AltanaChainInfo,
  type Token,
} from '../altana/altana-network.js';
import { AltanaWallets } from '../altana/altana.service.js';
import {
  enabledChains,
  tokenToAdd,
  tokensOn,
  type TokenToAdd,
} from '../altana/altana-settings.js';
import {
  IntegrationApiError,
  NeedsAccessError,
  ToolInputError,
} from '../integration-tools.js';
import { RELAY_DESTINATIONS } from '../relay/relay-network.js';
import { SpendingService } from '../spending/spending.service.js';
import { EvmChains, evmClient, NATIVE_TOKEN } from '../wallet/evm-chains.js';
import {
  WALLET_NETWORKS,
  type WalletNetwork,
} from '../wallet/wallet-network.js';
import { Wallets } from '../wallet/wallet.client.js';
import { WALLET_KINDS, type Dapp, type WalletKind } from './dapp.js';

export * from './dapp.js';

/** A network a wallet uses a dapp on. */
export interface DappChain {
  key: string;
  name: string;
  family: string;
  mainnet: boolean;
  chainId: number;
  explorer: string;
  /** Its coin's symbol: ETH, POL, CELO… */
  native: string;
  /** The stablecoins it has (USDC, USDT), where it has them. */
  tokens: Partial<Record<string, Token>>;
}

/** A call to send, and what it does, in words ("approving 5 USDC"), for when a step fails. */
export type WalletCall = { to: Address; data: Hex; step: string };

/** A contract function a call makes: what Altana's key must be allowed. */
export type ContractCall = { to: Address; signature: string };

/** The network's coin as a token to buy (Relay's zero address): the Privy wallet's coin, which pays its fees. */
export const NATIVE_OUT: Address = '0x0000000000000000000000000000000000000000';

export const isNative = (token: Token) =>
  token.address.toLowerCase() === NATIVE_OUT;

/** How a token shows in the changes of a run without sending (the coin as NATIVE_TOKEN). */
export const changeKey = (token: Token) =>
  isNative(token) ? NATIVE_TOKEN : token.address.toLowerCase();

/** What a dapp's action asks of the wallet, for `ready`. */
export interface WalletUse {
  /** What it pays out of the wallet: counted against the agent's spending limit. */
  spends?: { token: Token; units: bigint };
  /** Every token it moves in or out of the wallet. */
  tokens: Token[];
  /** The contract functions it calls. */
  contracts: ContractCall[];
  /** A token not added to the wallet yet may be, by approving (Altana). */
  addable?: boolean;
}

/**
 * One user's wallet on one network, for a dapp: what it holds, whether an
 * agent may make the dapp's calls from it, and sending them. A dapp's own
 * logic (quotes, markets, checks) is the same whatever the wallet; this
 * is what differs.
 */
export interface DappWallet {
  kind: WalletKind;
  /** The wallet app, for the chat's cards: "altana", or "wallet" for Privy. */
  walletApp: 'altana' | 'wallet';
  /** "Altana", "Privy". */
  name: string;
  address: Address;
  chain: DappChain;
  /** Reads the network (contracts' state), through a public node. */
  client: PublicClient;
  /** Tokens it can name by symbol here (beyond any by address). */
  known: Token[];
  /** "ETH", "POL": the coin by its symbol, when it can be bought here. */
  nativeOut?: Token;
  tokenInfo(address: Address): Promise<Token>;
  balance(token: Token): Promise<bigint>;
  /** What it holds of these tokens, by lowercase address. */
  balances(tokens: Token[]): Promise<Record<string, bigint>>;
  /** The tokens the agent may use here. */
  usable(): Promise<Token[]>;
  /**
   * Whether this agent may do this from the wallet: every reason it can't,
   * in words; whether approving makes or renews the wallet's key (Altana's
   * passkey); and a token approving adds to the wallet.
   */
  ready(
    agentId: string,
    use: WalletUse,
  ): Promise<{
    problems: string[];
    needsKey?: 'new' | 'renew';
    addToken?: TokenToAdd;
  }>;
  /** The agent's spending limit a payment, in words, if it has one. */
  limit(agentId: string): Promise<string | undefined>;
  /** About what `gas` costs in the network's coin, in words: "about 0.0004 ETH". */
  networkFee(gas: bigint): Promise<string | undefined>;
  /** The calls run as the wallet without sending them: whether they'd go through, and what it would gain or lose. */
  simulate(
    calls: WalletCall[],
  ): Promise<{ ok: boolean; changes: Record<string, bigint> }>;
  /** Sends the calls: the last transaction's hash, and whether it's still being confirmed. */
  send(
    agentId: string,
    calls: WalletCall[],
    contracts: ContractCall[],
  ): Promise<{ hash?: string; pending?: boolean }>;
}

/**
 * The user's wallets for any dapp: Altana and Privy, interchangeable. A
 * dapp says where it runs; this picks the wallet on a network (the one
 * asked for where both are there) and makes its calls. Refusals are in
 * words, for the agent.
 */
@Injectable()
export class DappWallets {
  constructor(
    private readonly altana: AltanaWallets,
    private readonly altanaChain: AltanaChain,
    private readonly spending: SpendingService,
    private readonly privy: Wallets,
    private readonly evm: EvmChains,
  ) {}

  /**
   * The networks a wallet of this kind uses the dapp on: the Altana
   * wallet's that are turned on, or the Privy wallet's; none when that
   * wallet isn't connected.
   */
  async chains(
    kind: WalletKind,
    userId: string,
    dapp: Dapp,
  ): Promise<DappChain[]> {
    const where = dapp.networks[kind];
    if (kind === 'privy')
      return (await this.privy.addresses(userId))
        ? WALLET_NETWORKS.filter((n) => where.includes(n.key)).map(privyChain)
        : [];
    const altana = await this.altana.walletOf(userId).catch(() => undefined);
    return altana
      ? enabledChains(altana.settings)
          .filter((c) => where.includes(c.key))
          .map(altanaChain)
      : [];
  }

  /** The user's wallets that can use the dapp on a network (both, where both are connected there). */
  async on(
    userId: string,
    chainKey: string,
    dapp: Dapp,
  ): Promise<WalletKind[]> {
    const chains = await Promise.all(
      WALLET_KINDS.map((k) => this.chains(k, userId, dapp)),
    );
    return WALLET_KINDS.filter((_, i) =>
      chains[i].some((c) => c.key === chainKey),
    );
  }

  /**
   * The user's wallet for the dapp on a network: the one asked for, else
   * the one that's there; refused in words if none is, or both are and it
   * isn't said which.
   */
  async pick(
    userId: string,
    chainKey: string,
    dapp: Dapp,
    wanted?: WalletKind,
  ): Promise<DappWallet> {
    const kinds: readonly WalletKind[] = wanted ? [wanted] : WALLET_KINDS;
    const chains = await Promise.all(
      kinds.map((k) => this.chains(k, userId, dapp)),
    );
    const here = kinds.flatMap((k, i) => {
      const chain = chains[i].find((c) => c.key === chainKey);
      return chain ? [{ kind: k, chain }] : [];
    });
    if (!here.length) {
      const where = kinds
        .map((k, i) =>
          chains[i].length
            ? `from the ${NAMES[k]} wallet on ${chains[i].map((c) => `${c.key} (${c.name})`).join(', ')}`
            : '',
        )
        .filter(Boolean);
      const altanaOnes = ALTANA_CHAINS.filter((c) =>
        dapp.networks.altana.includes(c.key),
      ).map((c) => c.name);
      if (!where.length && wanted !== 'altana')
        throw new NeedsAccessError(
          'wallet',
          wanted === 'privy'
            ? `Connect your Privy wallet to use ${dapp.name}.`
            : `${dapp.name} works from your Altana or Privy wallet, and neither is connected on a network it runs on: connect your Privy wallet to use it.`,
        );
      throw new ToolInputError(
        where.length
          ? `${dapp.runs ?? `${dapp.name} runs`} ${where.join('; ')}.`
          : `The Altana wallet isn't connected, or none of ${altanaOnes.join(', ') || 'its networks'} is turned on for it (the user turns one on in the Altana app).`,
      );
    }
    if (here.length > 1)
      throw new ToolInputError(
        `Both of the user's wallets are on ${here[0].chain.name}: say which with wallet ("altana" or "privy"), the one holding the money (ask the user if it isn't clear).`,
      );
    const [{ kind, chain }] = here;
    const extra = dapp.extraTokens?.(chain.key) ?? [];
    return kind === 'privy'
      ? this.privyWallet(userId, chain, dapp, extra)
      : this.altanaWallet(userId, chain, dapp, extra);
  }

  private async altanaWallet(
    userId: string,
    chain: DappChain,
    dapp: Dapp,
    extra: readonly Token[],
  ): Promise<DappWallet> {
    const { wallet, settings } = await this.altana.walletOf(userId);
    const info = chainNamed(chain.key)!;
    const sellable = tokensOn(settings, info);
    const key = () =>
      this.altana.keyFor(userId, info.key).catch((error: unknown) => {
        if (!(error instanceof ToolInputError)) throw error;
        return undefined;
      });
    const balances = async (tokens: Token[]) =>
      (await this.altanaChain.balances(info, wallet, tokens)).tokens;
    return {
      kind: 'altana',
      walletApp: 'altana',
      name: 'Altana',
      address: wallet,
      chain,
      client: createPublicClient({
        chain: info.sdk.chain,
        transport: http(info.sdk.publicRpcUrl),
      }) as PublicClient,
      known: [
        ...Object.values(info.tokens).filter((t): t is Token => !!t),
        ...settings.customTokens
          .filter((t) => t.chain === info.key)
          .map(({ symbol, address, decimals }) => ({
            symbol,
            address,
            decimals,
          })),
        ...extra,
      ],
      tokenInfo: (address) => this.altanaChain.tokenInfo(info, address),
      balance: async (token) =>
        (await balances([token]))[token.address.toLowerCase()] ?? 0n,
      balances,
      usable: async () => (await key())?.tokens ?? sellable,
      ready: async (agentId, use) => {
        const problems: string[] = [];
        let needsKey: 'new' | 'renew' | undefined;
        const k = await key();
        // A token not added to the wallet yet (by its contract address):
        // approving adds it, and renews the key to cover it.
        const addToken = use.addable
          ? use.tokens
              .map((t) => tokenToAdd(settings, info, t))
              .find((t) => !!t)
          : undefined;
        if (!k) needsKey = (await this.altana.hasKey(userId)) ? 'renew' : 'new';
        else if (
          addToken ||
          use.contracts.some((c) => !k.canCall(c.to, c.signature)) ||
          use.tokens.some(
            (m) => !k.tokens.some((t) => same(t.address, m.address)),
          )
        )
          needsKey = 'renew';
        for (const m of use.tokens)
          if (
            !sellable.some((t) => same(t.address, m.address)) &&
            !(addToken && same(addToken.address, m.address))
          )
            problems.push(
              m === use.spends?.token
                ? `Agents can't send ${m.symbol} from ${info.name} yet: the user turns it on in the Altana app (you can use ${sellable.map((t) => t.symbol).join(', ') || 'nothing yet'} there).`
                : `Agents can't use ${m.symbol} on ${info.name} yet: the user turns it on in the Altana app (you can use ${sellable.map((t) => t.symbol).join(', ') || 'nothing yet'} there).`,
            );
        if (use.spends && use.spends.units > 0n) {
          const overLimit = await this.spending
            .check(
              userId,
              agentId,
              'altana',
              use.spends.token,
              use.spends.units,
            )
            .then(() => undefined)
            .catch((error: unknown) => {
              if (!(error instanceof ToolInputError)) throw error;
              return error.message.replace(' Nothing was sent.', '');
            });
          if (overLimit) problems.push(overLimit);
        }
        return {
          problems,
          ...(needsKey && { needsKey }),
          ...(addToken && { addToken }),
        };
      },
      limit: async (agentId) => {
        const limit = await this.spending.limitOf(userId, agentId, 'altana');
        return limit ? `${limit} a payment` : undefined;
      },
      networkFee: async (gas) => {
        try {
          const wei = gas * (await this.altanaChain.gasPrice(info));
          return `about ${significant(wei, info.native.decimals)} ${info.native.symbol}`;
        } catch {
          return undefined;
        }
      },
      simulate: (calls) =>
        this.altanaChain.simulate(
          info,
          wallet,
          calls.map(({ to, data }) => ({ to, data })),
        ),
      send: async (_agentId, calls, contracts) => {
        const k = await key();
        if (!k)
          throw new ToolInputError(
            "You can't spend from this wallet yet: the user lets you when they approve with their passkey. Nothing was sent.",
          );
        if (contracts.some((c) => !k.canCall(c.to, c.signature)))
          throw new ToolInputError(
            `The wallet's key doesn't cover ${dapp.name}: the user renews it with their passkey (show them altana_show_limits). Nothing was sent.`,
          );
        // One batch: every call goes through, or none does.
        const result = await this.altanaChain.sendCalls(
          info,
          k.session,
          k.privateKey,
          calls.map(({ to, data }) => ({ to, data })),
        );
        return {
          ...(result.transactionHash && { hash: result.transactionHash }),
          ...(result.status === 'PENDING' && { pending: true }),
        };
      },
    };
  }

  private async privyWallet(
    userId: string,
    chain: DappChain,
    _dapp: Dapp,
    extra: readonly Token[],
  ): Promise<DappWallet> {
    const own = await this.privy.addresses(userId);
    if (!own)
      throw new NeedsAccessError(
        'wallet',
        'Connect your Privy wallet to use it here.',
      );
    const network = WALLET_NETWORKS.find((n) => n.key === chain.key)!;
    const wallet = getAddress(own.evm);
    const native: Token = {
      symbol: network.native.symbol,
      address: NATIVE_OUT,
      decimals: 18,
    };
    const known = [
      ...Object.values(chain.tokens).filter((t): t is Token => !!t),
      network.wrapped,
      ...extra,
    ];
    const balances = async (tokens: Token[]) => {
      const held = await this.evm.balances(
        network,
        wallet,
        tokens.filter((t) => !isNative(t)),
      );
      return {
        ...held.tokens,
        ...(tokens.some(isNative) && { [NATIVE_OUT]: held.native }),
      };
    };
    return {
      kind: 'privy',
      walletApp: 'wallet',
      name: 'Privy',
      address: wallet,
      chain,
      client: evmClient(network),
      known,
      nativeOut: native,
      tokenInfo: (address) => this.evm.tokenInfo(network, address),
      balance: async (token) =>
        (await balances([token]))[token.address.toLowerCase()] ?? 0n,
      balances,
      // Any token: every Privy transaction waits for the user's approval in
      // the chat, with no key or limit to check here.
      usable: async () => known,
      ready: async () => ({ problems: [] }),
      limit: async () => undefined,
      networkFee: async (gas) => {
        try {
          const wei = gas * (await this.evm.gasPrice(network));
          return `about ${significant(wei, 18)} ${network.native.symbol}`;
        } catch {
          return undefined;
        }
      },
      simulate: (calls) =>
        this.evm.simulate(
          network,
          wallet,
          calls.map(({ to, data }) => ({ to, data })),
        ),
      // One transaction at a time, each confirmed before the next (an
      // approval, then the call that uses it).
      send: async (_agentId, calls) => {
        const done: string[] = [];
        let last: Hex | undefined;
        for (const call of calls) {
          const failed = (what: string) =>
            new IntegrationApiError(
              422,
              `${done.length ? `The wallet went through with ${done.join(', then ')}; ` : ''}${call.step} ${what}, so nothing more was sent.`,
            );
          const hash = await this.privy.sendCall(
            userId,
            network,
            call,
            PRIVY_HASH_WAITS,
          );
          if (!hash) throw failed("hasn't been sent by Privy yet");
          if (!(await this.evm.confirmed(network, hash).catch(() => false)))
            throw failed(`didn't go through (${network.explorer}/tx/${hash})`);
          done.push(call.step);
          last = hash;
        }
        return last ? { hash: last } : {};
      },
    };
  }
}

const NAMES: Record<WalletKind, string> = { altana: 'Altana', privy: 'Privy' };

/** How often Privy is asked for a sponsored step's transaction before giving up: about a minute. */
const PRIVY_HASH_WAITS = 40;

function privyChain(n: WalletNetwork): DappChain {
  const dest = RELAY_DESTINATIONS.find((d) => d.key === n.key);
  return {
    key: n.key,
    name: n.name,
    family: n.key,
    mainnet: !n.testnet,
    chainId: n.chainId,
    explorer: n.explorer,
    native: n.native.symbol,
    tokens: {
      USDC: { symbol: 'USDC', address: getAddress(n.usdc), decimals: 6 },
      ...Object.fromEntries(
        Object.entries(dest?.tokens ?? {}).map(([symbol, t]) => [
          symbol,
          { symbol, address: getAddress(t.address), decimals: t.decimals },
        ]),
      ),
    },
  };
}

function altanaChain(c: AltanaChainInfo): DappChain {
  return {
    key: c.key,
    name: c.name,
    family: c.family,
    mainnet: c.mainnet,
    chainId: c.chainId,
    explorer: c.explorer,
    native: c.native.symbol,
    tokens: c.tokens,
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** "5 USDC", "0.0012 ETH". */
export const amount = (
  units: bigint,
  token: { symbol: string; decimals: number },
) => `${significant(units, token.decimals, 6)} ${token.symbol}`;
