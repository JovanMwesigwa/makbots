import { chainNamed } from './altana/altana-network.js';
import {
  cardNetwork,
  SOLANA,
  walletNetworkNamed,
} from './wallet/wallet-network.js';

/**
 * What kind of app it is: a calendar, email, team chat, issue tracking,
 * code hosting, a wallet, or a dapp (an on-chain app that runs on the
 * wallet, on some of its networks).
 */
export type IntegrationCategory =
  | 'calendar'
  | 'email'
  | 'chat'
  | 'tasks'
  | 'code'
  | 'wallet'
  | 'bridge'
  | 'dapp';

/** One thing a person can let an agent do with their account, e.g. "add events". */
export interface Permission {
  /** Stored and sent by the app, e.g. "create". */
  key: string;
  /** As people read it, e.g. "Add events" (approvals, the agent's instructions). */
  label: string;
  /** The agent functions it allows. */
  tools: readonly string[];
  /** Permissions it can't work without (moving an event needs seeing it first): granted with it. */
  requires?: readonly string[];
}

/**
 * The apps agents use through a person's connected account (Google Calendar,
 * Gmail…). Each lives in its own folder under src/integrations, the same
 * way (google-calendar/ is the model):
 * - `<name>.integration.ts`: this definition: what each permission allows;
 * - `<name>.client.ts`: the API client, with the user's token;
 * - `<name>.tools.ts`: the agent functions (`@AgentFunction()`), run through
 *   IntegrationTools (access checked, or asked for);
 * - `<name>.actions.ts`: what changes do once the user approves them;
 * - `<name>.module.ts`, added to AppModule; the definition to registry.ts.
 */
interface IntegrationBase {
  /** As in Agent.tools and on the Apps page, e.g. "google_calendar". */
  key: string;
  name: string;
  /** The account it goes through (Connection.provider). */
  provider: string;
  /**
   * Other accounts it also works through (Relay: the Altana wallet, or the
   * Privy one). It's connected when any of them is; an agent's access to it
   * is kept on each of them that's connected.
   */
  alsoVia?: readonly string[];
  /** What the provider must grant for it (OAuth scopes), asked for when it's connected. */
  scopes: readonly string[];
  permissions: readonly Permission[];
  /** For agents: what it covers, when that isn't plain from its name (a wallet's networks). */
  about?: string;
}

/**
 * An app agents use through a person's connected account. A dapp also says
 * the networks it runs on (`chains`, from its deployments), so an agent picks
 * one that runs where the user wants; nothing else has networks.
 */
export type Integration =
  | (IntegrationBase & { category: Exclude<IntegrationCategory, 'dapp'> })
  | (IntegrationBase & {
      category: 'dapp';
      /** Network keys: Altana's (altana-network.ts) or the Privy wallet's (wallet-network.ts). */
      chains: readonly string[];
    });

/**
 * A network a dapp runs on, as people read it: an Altana network, else the
 * Privy wallet's (Ethereum is both: the same chain).
 */
export function dappNetwork(key: string) {
  const altana = chainNamed(key);
  if (altana)
    return {
      key,
      name: altana.name,
      family: altana.family,
      mainnet: altana.mainnet,
    };
  if (key === SOLANA.key) return cardNetwork(key);
  const privy = walletNetworkNamed(key);
  return privy ? cardNetwork(privy.key) : undefined;
}

/** A dapp: an integration that runs on the wallet's networks. */
export type Dapp = Extract<Integration, { category: 'dapp' }>;

export const isDapp = (integration: Integration): integration is Dapp =>
  integration.category === 'dapp';

/** Every account an integration works through: its own, then the others. */
export const providersOf = (integration: Integration): readonly string[] => [
  integration.provider,
  ...(integration.alsoVia ?? []),
];

/** Has the user's connection been granted what the integration needs? */
export const isConnected = (
  integration: Integration,
  scopes: readonly string[],
): boolean => integration.scopes.every((s) => scopes.includes(s));

/** Every function an integration has. */
export const toolsOf = (integration: Integration): string[] =>
  integration.permissions.flatMap((p) => p.tools);

/**
 * The permissions asked for, with the ones they need added, in the
 * integration's order. Null if one isn't the integration's.
 */
export function withRequired(
  integration: Integration,
  keys: readonly string[],
): string[] | null {
  const wanted = new Set<string>();
  const add = (key: string): boolean => {
    const permission = integration.permissions.find((p) => p.key === key);
    if (!permission) return false;
    wanted.add(key);
    return (permission.requires ?? []).every(add);
  };
  if (!keys.every(add)) return null;
  return integration.permissions
    .map((p) => p.key)
    .filter((key) => wanted.has(key));
}

/** The agent functions a set of permissions allows. */
export function toolsFor(
  integration: Integration,
  keys: readonly string[],
): string[] {
  return integration.permissions
    .filter((p) => keys.includes(p.key))
    .flatMap((p) => p.tools);
}

/** The permissions a grant's tools add up to (each one whose tools are all there). */
export function permissionsOf(
  integration: Integration,
  tools: readonly string[],
): string[] {
  return integration.permissions
    .filter((p) => p.tools.every((t) => tools.includes(t)))
    .map((p) => p.key);
}
