import {
  type Integration,
  type IntegrationCategory,
  dappNetwork,
  isDapp,
  permissionsOf,
} from '../integration.js';
import { INTEGRATIONS } from '../registry.js';

export const INTEGRATION_CATEGORIES: IntegrationCategory[] = [
  'calendar',
  'email',
  'chat',
  'tasks',
  'code',
  'wallet',
  'bridge',
  'dapp',
];

/** An app that matched, and where the agent stands with it for this user. */
export interface FoundIntegration {
  integration: string;
  name: string;
  category: IntegrationCategory;
  about?: string;
  /** A dapp's networks. */
  networks?: string[];
  /** Connected: the user's account for it is linked. */
  status: 'connected' | 'not_connected';
  /** Each permission, and whether the agent has it. */
  permissions: { key: string; label: string; granted: boolean }[];
  /** What to do next with it. */
  next: string;
}

/** Where the agent stands on the user's apps (GrantsService). */
export interface AccessState {
  /** The app functions it's been granted. */
  granted: readonly string[];
  /** Connected apps (with what it lacks there, if anything). */
  connected: readonly string[];
  /** Apps the user could connect from the chat. */
  connectable: readonly string[];
}

const MAX_FOUND = 8;

/** "Wallets" finds "wallet": lowercased words, a plural's "s" dropped. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2)
    .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w));
}

/** Everything an app is findable by: its names, kind, what it covers and does. */
function textOf(integration: Integration): string {
  return [
    integration.key.replaceAll('_', ' '),
    integration.name,
    integration.category,
    integration.about ?? '',
    ...integration.permissions.flatMap((p) => [
      p.key,
      p.label,
      ...p.tools.map((t) => t.replaceAll('_', ' ')),
    ]),
    ...(isDapp(integration)
      ? integration.chains.map((c) => `${c} ${dappNetwork(c)?.name ?? ''}`)
      : []),
  ]
    .join(' ')
    .toLowerCase();
}

/**
 * The apps matching a search ("solana", "send email", category "wallet"),
 * best first, and what the agent can do with each for this user. Apps this
 * server can't connect, and the user hasn't, are left out. Words match
 * anywhere in an app's name, kind, about text, permissions or networks.
 */
export function findIntegrations(
  search: { query?: string; category?: string },
  state: AccessState,
  integrations: readonly Integration[] = INTEGRATIONS,
): FoundIntegration[] {
  const words = wordsOf(search.query ?? '');
  const usable = integrations.filter(
    (i) =>
      (!search.category || i.category === search.category) &&
      (state.connected.includes(i.key) || state.connectable.includes(i.key)),
  );
  const scored = usable
    .map((integration) => {
      if (!words.length) return { integration, score: 1 };
      const text = textOf(integration);
      const name = integration.name.toLowerCase();
      const score = words.reduce(
        (sum, w) =>
          sum + (name.includes(w) ? 3 : 0) + (text.includes(w) ? 1 : 0),
        0,
      );
      return { integration, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_FOUND);
  return scored.map(({ integration }) => describe(integration, state));
}

function describe(
  integration: Integration,
  state: AccessState,
): FoundIntegration {
  const connected = state.connected.includes(integration.key);
  const has = connected ? permissionsOf(integration, state.granted) : [];
  const permissions = integration.permissions.map((p) => ({
    key: p.key,
    label: p.label,
    granted: has.includes(p.key),
  }));
  const missing = permissions.some((p) => !p.granted);
  const next = !connected
    ? 'Not connected: call request_connect with it and the permissions you need, and the user connects it from the chat.'
    : missing
      ? 'Connected. Call its functions; for a permission you lack, the call (or request_access) asks the user for it.'
      : 'Connected, with every permission: call its functions.';
  return {
    integration: integration.key,
    name: integration.name,
    category: integration.category,
    ...(integration.about ? { about: integration.about } : {}),
    ...(isDapp(integration)
      ? {
          networks: integration.chains.map((c) => dappNetwork(c)?.name ?? c),
        }
      : {}),
    status: connected ? 'connected' : 'not_connected',
    permissions,
    next,
  };
}
