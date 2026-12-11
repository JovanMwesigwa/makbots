import { findIntegrations } from './find-integrations.js';

const none = { granted: [], connected: [], connectable: [] };
const everything = {
  granted: [],
  connected: [],
  connectable: [
    'gmail',
    'google_calendar',
    'github',
    'wallet',
    'altana',
    'uniswap',
    'aave',
    'textile',
  ],
};

describe('findIntegrations', () => {
  it('finds the wallet that covers a network by its about text', () => {
    const found = findIntegrations({ query: 'Solana balance' }, everything);
    expect(found[0]).toMatchObject({
      integration: 'wallet',
      status: 'not_connected',
    });
    expect(found[0].next).toContain('request_connect');
    // Altana comes up too, saying it has no Solana: the agent reads that.
    expect(found.find((f) => f.integration === 'altana')?.about).toContain(
      'no Solana',
    );
  });

  it('finds by plural words, and filters by category', () => {
    expect(
      findIntegrations({ query: 'wallets' }, everything).map(
        (f) => f.integration,
      ),
    ).toEqual(expect.arrayContaining(['wallet', 'altana']));
    expect(
      findIntegrations({ category: 'dapp' }, everything).map(
        (f) => f.integration,
      ),
    ).toEqual(['uniswap', 'aave', 'textile']);
  });

  it("gives a dapp's networks", () => {
    const [uniswap] = findIntegrations({ query: 'uniswap' }, everything);
    expect(uniswap.networks?.length).toBeGreaterThan(0);
  });

  it('says which permissions the agent has on a connected app', () => {
    const [calendar] = findIntegrations(
      { query: 'calendar events' },
      {
        granted: ['calendar_list_events', 'calendar_busy_times'],
        connected: ['google_calendar'],
        connectable: [],
      },
    );
    expect(calendar.status).toBe('connected');
    expect(calendar.permissions.find((p) => p.key === 'view')?.granted).toBe(
      true,
    );
    expect(calendar.permissions.find((p) => p.key === 'create')?.granted).toBe(
      false,
    );
    expect(calendar.next).toContain('request_access');
  });

  it("leaves out apps that can't be connected", () => {
    expect(findIntegrations({ query: 'email' }, none)).toEqual([]);
  });
});
