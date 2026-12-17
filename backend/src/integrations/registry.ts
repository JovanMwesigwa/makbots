import { LIMITLESS_ON } from './predictions/prediction-permissions.js';
import { GITHUB } from './github/github.integration.js';
import { GMAIL } from './gmail/gmail.integration.js';
import { LINEAR } from './linear/linear.integration.js';
import { SLACK } from './slack/slack.integration.js';
import { WALLET } from './wallet/wallet.integration.js';
import { PRIVY_BRIDGE } from './privy-bridge/privy-bridge.integration.js';
import { ALTANA } from './altana/altana.integration.js';
import { UNISWAP_APP } from './uniswap/uniswap.integration.js';
import { AAVE_APP } from './aave/aave.integration.js';
import { TEXTILE_APP } from './textile/textile.integration.js';
import { RELAY } from './relay/relay.integration.js';
import { JUPITER } from './jupiter/jupiter.integration.js';
import { ZEROX } from './zerox/zerox.integration.js';
import { COW } from './cow/cow.integration.js';
import { HYPERLIQUID } from './hyperliquid/hyperliquid.integration.js';
import { LIMITLESS } from './limitless/limitless.integration.js';
import { POLYMARKET } from './polymarket/polymarket.integration.js';
import { GOOGLE_CALENDAR } from './google-calendar/google-calendar.integration.js';
import { toolsOf, type Integration } from './integration.js';

/** Every integration. A new one adds its folder and its definition here. */
export const INTEGRATIONS: readonly Integration[] = [
  GOOGLE_CALENDAR,
  GMAIL,
  SLACK,
  LINEAR,
  GITHUB,
  // The user's own Privy app's wallet (bring your own keys), on several networks.
  WALLET,
  // Comes with the Privy wallet: cross-chain moves.
  PRIVY_BRIDGE,
  ALTANA,
  // Run on the Altana wallet.
  UNISWAP_APP,
  AAVE_APP,
  TEXTILE_APP,
  // Bridges and swaps, from either wallet.
  RELAY,
  // Swaps on Solana, from the Privy wallet.
  JUPITER,
  // Swaps on Ethereum and Base, from either wallet.
  ZEROX,
  // Market and limit orders, from the Privy wallet.
  COW,
  HYPERLIQUID,
  // Prediction markets, read-only and on paper.
  POLYMARKET,
  // Off for now (LIMITLESS_ON).
  ...(LIMITLESS_ON ? [LIMITLESS] : []),
];

export const INTEGRATION_KEYS = INTEGRATIONS.map((i) => i.key);

export function integrationNamed(key: string): Integration | undefined {
  return INTEGRATIONS.find((i) => i.key === key);
}

/** The integration a function belongs to, if any (e.g. calendar_create_event → google_calendar). */
export function integrationOf(functionName: string): Integration | undefined {
  return INTEGRATIONS.find((i) => toolsOf(i).includes(functionName));
}
