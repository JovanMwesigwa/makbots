import { Cron } from 'croner';

/** How often a schedule runs. */
export const REPEATS = [
  'once',
  'interval',
  'daily',
  'weekdays',
  'weekly',
  'monthly',
] as const;
export type Repeat = (typeof REPEATS)[number];

/** The most minutes an interval can be: a week. */
export const MAX_INTERVAL = 7 * 24 * 60;

/** When a schedule runs, as stored (Schedule). */
export interface Timing {
  repeat: string;
  /** once: when. interval: where its runs are counted from. */
  runAt?: Date | null;
  /** "08:00", in timeZone. */
  time?: string | null;
  /** 0 (Sunday) to 6. */
  days?: number[];
  dayOfMonth?: number | null;
  everyMinutes?: number | null;
  timeZone: string;
}

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function isTimeZone(timeZone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return true;
  } catch {
    return false;
  }
}

/** What's wrong with a timing, in words; null if it's whole. */
export function timingProblem(t: Timing): string | null {
  if (!(REPEATS as readonly string[]).includes(t.repeat))
    return 'Pick how often it runs.';
  if (!isTimeZone(t.timeZone)) return "That time zone isn't one we know.";
  switch (t.repeat as Repeat) {
    case 'once':
      return t.runAt ? null : 'Pick when it runs.';
    case 'interval': {
      const m = t.everyMinutes ?? 0;
      if (!Number.isInteger(m) || m < 1 || m > MAX_INTERVAL)
        return 'Pick an interval from 1 minute to 7 days.';
      return t.runAt ? null : 'Pick when it starts.';
    }
    case 'weekly':
      if (!t.days?.length) return 'Pick the days it runs.';
      if (t.days.some((d) => !Number.isInteger(d) || d < 0 || d > 6))
        return 'Pick the days it runs.';
      break;
    case 'monthly':
      if (!t.dayOfMonth || t.dayOfMonth < 1 || t.dayOfMonth > 28)
        return 'Pick a day of the month from 1 to 28.';
      break;
  }
  return t.time && TIME.test(t.time) ? null : 'Pick the time it runs.';
}

/** The timetable as a cron pattern (minute hour day month weekday); null for a one-off. */
export function cronOf(t: Timing): string | null {
  const [hour, minute] = (t.time ?? '00:00').split(':').map(Number);
  switch (t.repeat as Repeat) {
    case 'once':
    case 'interval':
      return null;
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekdays':
      return `${minute} ${hour} * * 1-5`;
    case 'weekly':
      return `${minute} ${hour} * * ${[...new Set(t.days)].sort((a, b) => a - b).join(',')}`;
    case 'monthly':
      return `${minute} ${hour} ${t.dayOfMonth} * *`;
  }
  return null;
}

/** When it runs next after `after`: null when it has nothing left (a one-off already past). */
export function nextRun(t: Timing, after: Date): Date | null {
  if (t.repeat === 'interval') {
    // Counted from its start: the first of its times after `after`.
    if (!t.runAt || !t.everyMinutes) return null;
    const every = t.everyMinutes * 60_000;
    const start = t.runAt.getTime();
    const passed = Math.floor((after.getTime() - start) / every) + 1;
    return new Date(start + Math.max(1, passed) * every);
  }
  const pattern = cronOf(t);
  if (!pattern) return t.runAt && t.runAt > after ? t.runAt : null;
  return new Cron(pattern, { timezone: t.timeZone, paused: true }).nextRun(
    after,
  );
}

/** "Weekdays at 08:00", "Every 3 hours", "Once, Mon 7 Dec at 08:00". */
export function describeTiming(t: Timing): string {
  const at = t.time ? ` at ${t.time}` : '';
  switch (t.repeat as Repeat) {
    case 'once': {
      if (!t.runAt) return 'Once';
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: t.timeZone,
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(t.runAt);
      const part = (type: string) =>
        parts.find((p) => p.type === type)?.value ?? '';
      return `Once, ${part('weekday')} ${part('day')} ${part('month')} at ${part('hour')}:${part('minute')}`;
    }
    case 'interval':
      return `Every ${interval(t.everyMinutes ?? 1)}`;
    case 'daily':
      return `Every day${at}`;
    case 'weekdays':
      return `Weekdays${at}`;
    case 'weekly': {
      // Monday first, as people read a week.
      const names = [...new Set(t.days)]
        .sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))
        .map((d) => DAY_NAMES[d]);
      const list =
        names.length > 1
          ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
          : names[0];
      return `Every ${list}${at}`;
    }
    case 'monthly':
      return `Monthly on the ${ordinal(t.dayOfMonth ?? 1)}${at}`;
  }
  return '';
}

/** "minute", "30 minutes", "2 hours", "day": in the biggest whole unit. */
function interval(minutes: number): string {
  const [n, unit] =
    minutes % 1440 === 0
      ? [minutes / 1440, 'day']
      : minutes % 60 === 0
        ? [minutes / 60, 'hour']
        : [minutes, 'minute'];
  return n === 1 ? unit : `${n} ${unit}s`;
}

function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;
}
