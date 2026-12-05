import { AAVE } from './aave/aave-network.js';
import { isDapp } from './integration.js';
import { INTEGRATIONS } from './registry.js';
import { TEXTILE } from './textile/textile-network.js';
import { UNISWAP } from './uniswap/uniswap-network.js';

describe('INTEGRATIONS', () => {
  it('gives every app a category, and each dapp the networks it is deployed on', () => {
    const deployed: Record<string, object> = {
      uniswap: UNISWAP,
      aave: AAVE,
      textile: TEXTILE,
    };
    const dapps = INTEGRATIONS.filter(isDapp);
    expect(dapps.map((d) => d.key)).toEqual(['uniswap', 'aave', 'textile']);
    for (const d of dapps) {
      expect(d.chains.length).toBeGreaterThan(0);
      expect([...d.chains].sort()).toEqual(Object.keys(deployed[d.key]).sort());
    }
    expect(
      Object.fromEntries(INTEGRATIONS.map((i) => [i.key, i.category])),
    ).toEqual({
      google_calendar: 'calendar',
      gmail: 'email',
      github: 'code',
      altana: 'wallet',
      uniswap: 'dapp',
      aave: 'dapp',
      textile: 'dapp',
    });
  });
});
