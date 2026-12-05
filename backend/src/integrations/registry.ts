import { GITHUB } from './github/github.integration.js';
import { GMAIL } from './gmail/gmail.integration.js';
import { ALTANA } from './altana/altana.integration.js';
import { UNISWAP_APP } from './uniswap/uniswap.integration.js';
import { AAVE_APP } from './aave/aave.integration.js';
import { TEXTILE_APP } from './textile/textile.integration.js';
import { GOOGLE_CALENDAR } from './google-calendar/google-calendar.integration.js';
import { toolsOf, type Integration } from './integration.js';

/** Every integration. A new one adds its folder and its definition here. */
export const INTEGRATIONS: readonly Integration[] = [
  GOOGLE_CALENDAR,
  GMAIL,
  GITHUB,
  // The Privy wallet (wallet/) is paused: Altana is the wallet for now.
  ALTANA,
  // Run on the Altana wallet.
  UNISWAP_APP,
  AAVE_APP,
  TEXTILE_APP,
];

export const INTEGRATION_KEYS = INTEGRATIONS.map((i) => i.key);

export function integrationNamed(key: string): Integration | undefined {
  return INTEGRATIONS.find((i) => i.key === key);
}

/** The integration a function belongs to, if any (e.g. calendar_create_event → google_calendar). */
export function integrationOf(functionName: string): Integration | undefined {
  return INTEGRATIONS.find((i) => toolsOf(i).includes(functionName));
}
