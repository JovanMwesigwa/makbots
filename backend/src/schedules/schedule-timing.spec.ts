import {
  cronOf,
  describeTiming,
  nextRun,
  timingProblem,
  type Timing,
} from './schedule-timing.js';

// Saturday 5 Dec 2026, 10:00 UTC (11:00 in Lagos).
const now = new Date('2026-12-05T10:00:00Z');
const lagos = (t: Omit<Timing, 'timeZone'>): Timing => ({
  timeZone: 'Africa/Lagos',
  ...t,
});

describe('schedule timing', () => {
  it('runs at the time of day where the user is', () => {
    const weekdays = lagos({ repeat: 'weekdays', time: '08:00' });
    expect(cronOf(weekdays)).toBe('0 8 * * 1-5');
    // Saturday: next is Monday, 08:00 in Lagos (07:00 UTC).
    expect(nextRun(weekdays, now)?.toISOString()).toBe(
      '2026-12-07T07:00:00.000Z',
    );
    const daily = lagos({ repeat: 'daily', time: '12:30' });
    expect(nextRun(daily, now)?.toISOString()).toBe('2026-12-05T11:30:00.000Z');
  });

  it('works out each kind of timetable', () => {
    const weekly = lagos({ repeat: 'weekly', time: '09:15', days: [3, 1] });
    expect(cronOf(weekly)).toBe('15 9 * * 1,3');
    expect(nextRun(weekly, now)?.toISOString()).toBe(
      '2026-12-07T08:15:00.000Z',
    );
    const monthly = lagos({ repeat: 'monthly', time: '07:00', dayOfMonth: 1 });
    expect(nextRun(monthly, now)?.toISOString()).toBe(
      '2027-01-01T06:00:00.000Z',
    );
    // An interval: counted from its start, whatever the clock says.
    const start = new Date('2026-12-05T09:47:00Z');
    const every = lagos({ repeat: 'interval', everyMinutes: 30, runAt: start });
    expect(cronOf(every)).toBeNull();
    expect(nextRun(every, start)?.toISOString()).toBe(
      '2026-12-05T10:17:00.000Z',
    );
    // Runs missed (nothing ran 09:47 to 10:00): the next one to come, once.
    expect(nextRun(every, now)?.toISOString()).toBe('2026-12-05T10:17:00.000Z');
    expect(
      nextRun(every, new Date('2026-12-05T10:17:00Z'))?.toISOString(),
    ).toBe('2026-12-05T10:47:00.000Z');
    // A one-off: its time, then nothing.
    const runAt = new Date('2026-12-06T09:00:00Z');
    const once = lagos({ repeat: 'once', runAt });
    expect(nextRun(once, now)).toEqual(runAt);
    expect(nextRun(once, runAt)).toBeNull();
  });

  it('says it in words', () => {
    expect(describeTiming(lagos({ repeat: 'weekdays', time: '08:00' }))).toBe(
      'Weekdays at 08:00',
    );
    const every = (everyMinutes: number) =>
      describeTiming(lagos({ repeat: 'interval', everyMinutes, runAt: now }));
    expect(every(1)).toBe('Every minute');
    expect(every(30)).toBe('Every 30 minutes');
    expect(every(60)).toBe('Every hour');
    expect(every(120)).toBe('Every 2 hours');
    expect(every(90)).toBe('Every 90 minutes');
    expect(every(2880)).toBe('Every 2 days');
    expect(
      describeTiming(lagos({ repeat: 'weekly', time: '09:00', days: [0, 1] })),
    ).toBe('Every Mon and Sun at 09:00');
    expect(
      describeTiming(
        lagos({ repeat: 'monthly', time: '07:00', dayOfMonth: 2 }),
      ),
    ).toBe('Monthly on the 2nd at 07:00');
    expect(
      describeTiming(
        lagos({ repeat: 'once', runAt: new Date('2026-12-07T07:00:00Z') }),
      ),
    ).toBe('Once, Mon 7 Dec at 08:00');
  });

  it('says what is missing', () => {
    expect(timingProblem(lagos({ repeat: 'daily' }))).toBe(
      'Pick the time it runs.',
    );
    expect(timingProblem(lagos({ repeat: 'weekly', time: '08:00' }))).toBe(
      'Pick the days it runs.',
    );
    expect(
      timingProblem(lagos({ repeat: 'interval', everyMinutes: 0, runAt: now })),
    ).toBe('Pick an interval from 1 minute to 7 days.');
    expect(
      timingProblem(
        lagos({ repeat: 'interval', everyMinutes: 10081, runAt: now }),
      ),
    ).toBe('Pick an interval from 1 minute to 7 days.');
    expect(
      timingProblem({ repeat: 'daily', time: '08:00', timeZone: 'Mars/Base' }),
    ).toBe("That time zone isn't one we know.");
    expect(
      timingProblem(lagos({ repeat: 'monthly', time: '08:00', dayOfMonth: 1 })),
    ).toBeNull();
  });
});
