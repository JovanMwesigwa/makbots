import type { AltanaChainInfo } from './altana/altana-network.js';

/**
 * What kind of app it is: a calendar, email, code hosting, a wallet, or a
 * dapp (an on-chain app that runs on the wallet, on some of its networks).
 */
export type IntegrationCategory =
  'calendar' | 'email' | 'code' | 'wallet' | 'dapp';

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
  /** What the provider must grant for it (OAuth scopes), asked for when it's connected. */
  scopes: readonly string[];
  permissions: readonly Permission[];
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
      chains: readonly AltanaChainInfo['key'][];
    });

/** A dapp: an integration that runs on the wallet's networks. */
export type Dapp = Extract<Integration, { category: 'dapp' }>;

export const isDapp = (integration: Integration): integration is Dapp =>
  integration.category === 'dapp';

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
