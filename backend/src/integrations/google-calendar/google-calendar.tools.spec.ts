import { eventIdFor } from './google-calendar.actions.js';
import { describeWhen } from './google-calendar.tools.js';

describe('calendar tools', () => {
  it('describes times in the user’s zone, and all-day events by date', () => {
    expect(
      describeWhen(
        '2026-12-04T15:00:00+00:00',
        '2026-12-04T15:30:00+00:00',
        'Europe/Berlin',
      ),
    ).toBe('Fri 4 Dec, 16:00–16:30');
    expect(
      describeWhen('2026-12-04T23:00:00Z', '2026-12-05T01:00:00Z', 'UTC'),
    ).toBe('Fri 4 Dec, 23:00 – Sat 5 Dec, 01:00');
    expect(describeWhen('2026-12-04', '2026-12-05')).toBe('Fri 4 Dec, all day');
    expect(describeWhen('2026-12-04', '2026-12-07')).toBe(
      'Fri 4 Dec – Sun 6 Dec, all day',
    );
    // An unknown zone falls back to UTC rather than failing.
    expect(
      describeWhen('2026-12-04T15:00:00Z', '2026-12-04T16:00:00Z', 'Mars/Base'),
    ).toBe('Fri 4 Dec, 15:00–16:00');
  });

  it('makes Google event ids from approval ids (0-9, a-v only)', () => {
    const id = eventIdFor('3F2504E0-4F89-11D3-9A0C-0305E82C3301');
    expect(id).toBe('3f2504e04f8911d39a0c0305e82c3301');
    expect(id).toMatch(/^[0-9a-v]{5,1024}$/);
  });
});
