import {
  describeTiming,
  nextRun,
  REPEATS,
  timingProblem,
  type Timing,
} from './schedule-timing.js';

/** A schedule an agent proposes in the chat (schedule_create), as stored on its approval. */
export type ScheduleProposal = {
  name: string;
  instruction: string;
  repeat: string;
  /** once: when (ISO). */
  runAt?: string;
  /** "08:00". */
  time?: string;
  /** weekly: 0 (Sunday) to 6. */
  days?: number[];
  dayOfMonth?: number;
  everyMinutes?: number;
  timeZone: string;
};

const DAYS: Record<string, number> = {
  sun: 0,
  mon: 1,
  tue: 2,
  wed: 3,
  thu: 4,
  fri: 5,
  sat: 6,
};

/** "mon", "Monday", or 1: a day of the week, 0 (Sunday) to 6; NaN if it isn't one. */
function dayOf(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value !== 'string') return NaN;
  return DAYS[value.trim().slice(0, 3).toLowerCase()] ?? NaN;
}

const text = (value: unknown, max: number, what: string): string => {
  const s = typeof value === 'string' ? value.trim() : '';
  if (!s) throw new Error(`Give it ${what}.`);
  if (s.length > max) throw new Error(`Keep ${what} under ${max} characters.`);
  return s;
};

const int = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isInteger(value)
    ? value
    : typeof value === 'string' && /^\d+$/.test(value.trim())
      ? Number(value)
      : undefined;

/**
 * A proposal checked: its fields as the API stores them (only what its kind
 * of repeat uses), or an Error saying what's wrong, in words. `now` is
 * where an interval would count from, and what a one-off must be after.
 */
export function proposalOf(
  raw: Record<string, unknown>,
  timeZone: string,
  now = new Date(),
): ScheduleProposal {
  const name = text(raw.name, 80, 'a name');
  const instruction = text(raw.instruction, 2000, 'something to do');
  const repeat = typeof raw.repeat === 'string' ? raw.repeat : '';
  if (!(REPEATS as readonly string[]).includes(repeat))
    throw new Error('Pick how often it runs.');
  const proposal: ScheduleProposal = { name, instruction, repeat, timeZone };
  if (repeat === 'once') {
    const at = typeof raw.runAt === 'string' ? new Date(raw.runAt) : null;
    if (!at || Number.isNaN(at.getTime()))
      throw new Error('Pick when it runs.');
    proposal.runAt = at.toISOString();
  } else if (repeat === 'interval') {
    proposal.everyMinutes = int(raw.everyMinutes);
  } else {
    proposal.time = typeof raw.time === 'string' ? raw.time.trim() : undefined;
    if (repeat === 'weekly')
      proposal.days = [
        ...new Set((Array.isArray(raw.days) ? raw.days : []).map(dayOf)),
      ].sort((a, b) => a - b);
    if (repeat === 'monthly') proposal.dayOfMonth = int(raw.dayOfMonth);
  }
  const timing = timingFor(proposal, now);
  const problem = timingProblem(timing);
  if (problem) throw new Error(problem);
  if (!nextRun(timing, now)) throw new Error('Pick a time in the future.');
  return proposal;
}

/** Its timing, an interval counted from `now`. */
export function timingFor(p: ScheduleProposal, now = new Date()): Timing {
  return {
    repeat: p.repeat,
    runAt:
      p.repeat === 'once' && p.runAt
        ? new Date(p.runAt)
        : p.repeat === 'interval'
          ? now
          : null,
    time: p.time ?? null,
    days: p.days ?? [],
    dayOfMonth: p.dayOfMonth ?? null,
    everyMinutes: p.everyMinutes ?? null,
    timeZone: p.timeZone,
  };
}

/** "Morning inbox · Weekdays at 08:00": what the approval says. */
export function proposalDetail(p: ScheduleProposal): string {
  return `${p.name} · ${describeTiming(timingFor(p))}`;
}
