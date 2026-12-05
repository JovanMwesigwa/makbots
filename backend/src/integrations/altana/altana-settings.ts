import {
  ALTANA_CHAINS,
  BUILTIN_ASSETS,
  FIRST_CHAINS,
  MAIN_CHAINS,
  isAvailable,
  type AltanaChainInfo,
  type BuiltinAsset,
  type Token,
} from './altana-network.js';
import { ToolInputError } from '../integration-tools.js';

type ChainKey = AltanaChainInfo['key'];

/**
 * The most the wallet's key may spend in a UTC day, of a token or of the
 * network's own coin (its fees included): enforced by the wallet on-chain.
 * Each token has its own (by symbol: 1 USDT isn't 1 cNGN); this one is for
 * any token without.
 */
export const DEFAULT_DAILY_CAP = '100';
export const CAP_AMOUNT = /^\d{1,12}(\.\d{1,6})?$/;
const isCap = (v: unknown): v is string =>
  typeof v === 'string' && CAP_AMOUNT.test(v) && Number(v) > 0;

/** The wallet's listing in a network's ERC-8004 registry, as an agent. */
export type AgentIdentity = { agentId: string; transactionHash?: string };

/** A token the user added by its contract address, on one chain. */
export type CustomToken = Token & { chain: ChainKey };

/**
 * What the user lets their agents use on their Altana wallet
 * (Connection.settings): which chains, which built-in tokens, and tokens of
 * their own. An agent's session is made from these when the user grants it.
 */
export type AltanaSettings = {
  /** The chains the wallet was made on: the only ones it can ever use. */
  walletChains: ChainKey[];
  /** The chains agents may use (of walletChains). */
  chains: ChainKey[];
  /** The built-in tokens agents may send, wherever the chain has them. */
  assets: BuiltinAsset[];
  customTokens: CustomToken[];
  /** The key's daily cap for a token without its own ("100"). */
  dailyCap: string;
  /** Each token's own daily cap, by its symbol in capitals ("USDT": "20", "CELO": "5"). */
  caps: Record<string, string>;
  /** Where the wallet is registered as an agent (ERC-8004), by network. */
  identities: Partial<Record<ChainKey, AgentIdentity>>;
};

const isChain = (key: unknown): key is ChainKey =>
  ALTANA_CHAINS.some((c) => c.key === key);

/** The stored settings, or what a wallet without any had: Celo and USDC. */
export function settingsOf(raw: unknown): AltanaSettings {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Partial<
    Record<keyof AltanaSettings, unknown>
  >;
  const list = (v: unknown) => (Array.isArray(v) ? v : []);
  const walletChains = Array.isArray(s.walletChains)
    ? s.walletChains.filter(isChain)
    : FIRST_CHAINS;
  return {
    walletChains,
    chains: Array.isArray(s.chains)
      ? s.chains.filter(isChain).filter((c) => walletChains.includes(c))
      : walletChains,
    assets: Array.isArray(s.assets)
      ? BUILTIN_ASSETS.filter((a) => (s.assets as unknown[]).includes(a))
      : ['USDC'],
    customTokens: list(s.customTokens).filter(
      (t): t is CustomToken =>
        !!t &&
        typeof t === 'object' &&
        isChain((t as CustomToken).chain) &&
        typeof (t as CustomToken).address === 'string' &&
        typeof (t as CustomToken).symbol === 'string' &&
        typeof (t as CustomToken).decimals === 'number',
    ),
    dailyCap: isCap(s.dailyCap) ? s.dailyCap : DEFAULT_DAILY_CAP,
    caps: Object.fromEntries(
      Object.entries(s.caps && typeof s.caps === 'object' ? s.caps : {}).filter(
        ([, cap]) => isCap(cap),
      ),
    ),
    identities: Object.fromEntries(
      Object.entries(
        s.identities && typeof s.identities === 'object' ? s.identities : {},
      ).filter(
        ([chain, id]) =>
          isChain(chain) &&
          typeof (id as AgentIdentity | null)?.agentId === 'string',
      ),
    ) as AltanaSettings['identities'],
  };
}

/**
 * A new wallet's settings: the networks the user picked when making it (by
 * default the main networks, one per chain; never one coming soon), USDC
 * and USDT.
 */
export function newSettings(
  walletChains: ChainKey[],
  enabled: ChainKey[] = MAIN_CHAINS,
): AltanaSettings {
  // The first picked of each chain, in the networks' order.
  const families = new Set<string>();
  const picked = enabled
    .map((key) => ALTANA_CHAINS.find((c) => c.key === key))
    .filter(
      (c): c is AltanaChainInfo =>
        !!c &&
        isAvailable(c) &&
        walletChains.includes(c.key) &&
        !families.has(c.family) &&
        !!families.add(c.family),
    );
  const chains = ALTANA_CHAINS.filter((c) => picked.includes(c)).map(
    (c) => c.key,
  );
  return {
    walletChains,
    chains,
    assets: [...BUILTIN_ASSETS],
    customTokens: [],
    dailyCap: DEFAULT_DAILY_CAP,
    caps: {},
    identities: {},
  };
}

/** The chains agents may use, in order (one turned on before it was coming soon isn't). */
export function enabledChains(settings: AltanaSettings): AltanaChainInfo[] {
  return ALTANA_CHAINS.filter(
    (c) => settings.chains.includes(c.key) && isAvailable(c),
  );
}

/** The tokens agents may send on a chain: the built-in ones turned on, and the user's own. */
export function tokensOn(settings: AltanaSettings, chain: AltanaChainInfo) {
  return [
    ...settings.assets.flatMap((a) =>
      chain.tokens[a] ? [chain.tokens[a]] : [],
    ),
    ...settings.customTokens
      .filter((t) => t.chain === chain.key)
      .map(({ symbol, address, decimals }) => ({ symbol, address, decimals })),
  ];
}

/** "Celo Sepolia, Base Sepolia": where agents may use it. */
export function networksText(raw: unknown): string {
  const chains = enabledChains(settingsOf(raw));
  return chains.length ? chains.map((c) => c.name).join(', ') : 'No chains on';
}

/** A token the wallet's tokens don't have yet: approving adds it, and updates the key. */
export interface TokenToAdd {
  chain: AltanaChainInfo['key'];
  address: string;
  symbol: string;
}

/**
 * What approving must add to the wallet's tokens for an agent to use
 * `token` on `chain`: nothing if it's there already. A built-in one the
 * user turned off is refused: they turn it back on in the Altana app.
 */
export function tokenToAdd(
  settings: AltanaSettings,
  chain: AltanaChainInfo,
  token: { symbol: string; address: string },
): TokenToAdd | undefined {
  const same = (t: { address: string }) =>
    t.address.toLowerCase() === token.address.toLowerCase();
  if (tokensOn(settings, chain).some(same)) return undefined;
  const builtin = Object.values(chain.tokens).find((t) => t && same(t));
  if (builtin)
    throw new ToolInputError(
      `${builtin.symbol} is turned off for this wallet on ${chain.name}: the user can turn it on in the Altana app.`,
    );
  return { chain: chain.key, address: token.address, symbol: token.symbol };
}

/** A token's daily cap: its own, or the one for tokens without. */
export const capOf = (settings: AltanaSettings, symbol: string) =>
  settings.caps[symbol.toUpperCase()] ?? settings.dailyCap;

/**
 * The tokens agents may use, each once by symbol (USDC on two networks is
 * one), the networks' coins first: what each daily cap is set for.
 */
export function cappedSymbols(settings: AltanaSettings): string[] {
  const chains = enabledChains(settings);
  return [
    ...new Set([
      ...chains.map((c) => c.native.symbol),
      ...chains.flatMap((c) => tokensOn(settings, c).map((t) => t.symbol)),
    ]),
  ];
}
