import type { Token } from '../altana/altana-network.js';

/** The user's wallets that make a dapp's calls: their Altana wallet, or their Privy one. */
export const WALLET_KINDS = ['altana', 'privy'] as const;
export type WalletKind = (typeof WALLET_KINDS)[number];

/** The `wallet` input of a dapp's tools: which wallet, where both are on the network. */
export const WALLET_INPUT = {
  type: 'string',
  enum: WALLET_KINDS,
  description:
    'Which of the user\'s wallets: "altana" or "privy". Only needed where both are on the network (you are told when); the one holding the money.',
} as const;

/** A dapp, as the wallet layer needs it: its name, and the networks it runs on with each wallet. */
export interface Dapp {
  /** "Aave", "Relay": for refusals. */
  name: string;
  /** Where it runs, as the start of a sentence: "Relay swaps" ("Aave runs" if not given). */
  runs?: string;
  /** The network keys it runs on, by wallet. */
  networks: Record<WalletKind, readonly string[]>;
  /** Tokens it knows by symbol on a network, beyond the wallet's own. */
  extraTokens?: (chainKey: string) => readonly Token[];
}

/** Every network a dapp runs on, with any wallet: for its tools and its app. */
export const networksOf = (dapp: Pick<Dapp, 'networks'>): string[] => [
  ...new Set(WALLET_KINDS.flatMap((k) => dapp.networks[k])),
];
