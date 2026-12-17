import { AAVE } from './aave/aave-network.js';
import { isDapp } from './integration.js';
import { INTEGRATIONS } from './registry.js';
import { TEXTILE } from './textile/textile-network.js';
import { UNISWAP } from './uniswap/uniswap-network.js';
import { PRIVY_RELAY_ORIGINS, RELAY_ORIGINS } from './relay/relay-network.js';
import { ZEROX_NETWORKS } from './zerox/zerox-network.js';
import { COW_PATHS } from './cow/cow-network.js';
import { HYPERLIQUID_DAPP } from './hyperliquid/hyperliquid-network.js';
import { LIMITLESS_ON } from './predictions/prediction-permissions.js';

describe('INTEGRATIONS', () => {
  it('gives every app a category, and each dapp the networks it is deployed on', () => {
    const deployed: Record<string, object> = {
      uniswap: UNISWAP,
      aave: AAVE,
      textile: TEXTILE,
      // From either wallet: the Altana wallet's networks and the Privy wallet's.
      relay: Object.fromEntries(
        [...RELAY_ORIGINS, ...PRIVY_RELAY_ORIGINS].map((k) => [k, true]),
      ),
      // The Privy wallet's Solana address.
      jupiter: { solana: true },
      // From either wallet.
      // The Privy wallet's networks CoW runs on.
      cow: COW_PATHS,
      // Deposits from the Privy wallet's network Hyperliquid's bridge is on.
      hyperliquid: Object.fromEntries(
        HYPERLIQUID_DAPP.networks.privy.map((k) => [k, true]),
      ),
      zerox: Object.fromEntries(
        [...ZEROX_NETWORKS.altana, ...ZEROX_NETWORKS.privy].map((k) => [
          k,
          true,
        ]),
      ),
      // Polymarket settles on Polygon.
      polymarket: { polygon: true },
      // Limitless trades on Base.
      limitless: { base: true },
    };
    const dapps = INTEGRATIONS.filter(isDapp);
    expect(dapps.map((d) => d.key)).toEqual([
      'uniswap',
      'aave',
      'textile',
      'relay',
      'jupiter',
      'zerox',
      'cow',
      'hyperliquid',
      'polymarket',
      ...(LIMITLESS_ON ? ['limitless'] : []),
    ]);
    for (const d of dapps) {
      expect(d.chains.length).toBeGreaterThan(0);
      expect([...d.chains].sort()).toEqual(Object.keys(deployed[d.key]).sort());
    }
    expect(
      Object.fromEntries(INTEGRATIONS.map((i) => [i.key, i.category])),
    ).toEqual({
      google_calendar: 'calendar',
      gmail: 'email',
      slack: 'chat',
      linear: 'tasks',
      github: 'code',
      wallet: 'wallet',
      privy_bridge: 'bridge',
      altana: 'wallet',
      uniswap: 'dapp',
      aave: 'dapp',
      textile: 'dapp',
      relay: 'dapp',
      jupiter: 'dapp',
      zerox: 'dapp',
      cow: 'dapp',
      hyperliquid: 'dapp',
      polymarket: 'dapp',
      ...(LIMITLESS_ON ? { limitless: 'dapp' } : {}),
    });
  });
});
