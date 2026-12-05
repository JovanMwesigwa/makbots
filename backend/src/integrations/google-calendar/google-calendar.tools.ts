import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import type {
  CreateInput,
  OfferInput,
  OfferedTime,
} from './google-calendar.actions.js';
import { GrantsService } from '../grants/grants.service.js';
import {
  GoogleCalendar,
  type CalendarEvent,
  type EventFields,
} from './google-calendar.client.js';

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** A moment with its UTC offset ("Z" or "+01:00"), so the model never leaves the zone to chance. */
const DATE_TIME =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;
/** The longest window one lookup covers. */
const MAX_RANGE_DAYS = 92;
/** How many times an offer can give the user to pick from. */
const MAX_OFFERED = 5;
/** Around the times offered, the busy times shown (the whole working day of each). */
const AROUND_MS = 14 * 3_600_000;

const TIME = (
  what: string,
): { type: 'string'; description: string; maxLength: number } => ({
  type: 'string',
  description: `${what}: ISO 8601 with the UTC offset, in the user's time zone (e.g. "2026-12-04T15:00:00+01:00"), or "YYYY-MM-DD" for an all-day event (the end date is the day after the last day)`,
  maxLength: 40,
});
const FIELDS = {
  title: { type: 'string', description: 'The event title', maxLength: 200 },
  start: TIME('Start'),
  end: TIME('End'),
  description: {
    type: 'string',
    description: 'Notes or agenda',
    maxLength: 4000,
  },
  location: {
    type: 'string',
    description: 'A place or a call link',
    maxLength: 500,
  },
  attendees: {
    type: 'array',
    description:
      "Guests' email addresses. They are emailed an invite: only add people the user named.",
    items: { type: 'string', maxLength: 254 },
    maxItems: 50,
  },
} satisfies Record<string, ToolProp>;

/** A lookup or request the tool can't do, told to the model rather than thrown. */
class CalendarInputError extends ToolInputError {}

/**
 * The agent functions for the user's Google Calendar. An agent gets the
 * ones the person it's working for has granted it (GrantsService: view,
 * create, update, delete), on their connected Google, and each checks that
 * grant again. Looking runs at once; creating, changing and deleting events only
 * ask (ApprovalsService), and happen once the user approves in the chat:
 * guests get emails.
 */
@Injectable()
@Can.Anyone()
export class GoogleCalendarTools {
  constructor(
    private readonly calendar: GoogleCalendar,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
    private readonly grants: GrantsService,
  ) {}

  @AgentFunction({
    name: 'calendar_list_events',
    description:
      "Lists the events on the user's Google Calendar between two times, soonest first. Use it to answer what's on, and to find an event's id before changing or deleting it.",
    inputSchema: objectSchema<{
      from: string;
      to: string;
      query?: string;
    }>(
      {
        from: TIME('From'),
        to: TIME('To'),
        query: {
          type: 'string',
          description:
            'Only events matching these words (title, notes, guests)',
          maxLength: 200,
        },
      },
      ['from', 'to'],
    ),
  })
  listEvents(
    input: { from: string; to: string; query?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('calendar_list_events', ctx, async () => {
      const range = checkRange(input.from, input.to);
      return this.calendar.listEvents(
        currentReply().userId,
        { ...range, query: input.query },
        ctx.signal,
      );
    });
  }

  @AgentFunction({
    name: 'calendar_busy_times',
    description:
      'When the user is busy between two times, from their Google Calendar. Use it to find free time: the gaps between the busy periods (in working hours, unless they say otherwise).',
    inputSchema: objectSchema<{ from: string; to: string }>(
      { from: TIME('From'), to: TIME('To') },
      ['from', 'to'],
    ),
  })
  busyTimes(input: { from: string; to: string }, ctx: AgentFunctionContext) {
    return this.runner.run('calendar_busy_times', ctx, () =>
      this.calendar.busy(
        currentReply().userId,
        checkRange(input.from, input.to),
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'calendar_create_event',
    description:
      'Asks the user to approve adding an event to their Google Calendar. It answers "pending": the event is created only once they approve (guests are then emailed an invite), and you will be told the outcome.',
    inputSchema: objectSchema<CreateInput>(FIELDS, ['title', 'start', 'end']),
  })
  createEvent(input: CreateInput, ctx: AgentFunctionContext) {
    return this.runner.run('calendar_create_event', ctx, async () => {
      checkSpan(input.start, input.end);
      const reply = currentReply();
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'calendar_create_event',
        input,
        title: 'Add to your calendar',
        detail: describeEvent(input, reply.timeZone),
      });
    });
  }

  @AgentFunction({
    name: 'calendar_offer_times',
    description:
      'Offers the user a few times for an event to pick from, in the chat, with their calendar (and their guests\', where visible) for each day. Find free times first (calendar_busy_times) when you can. It answers "pending": the event is added at the time they pick (guests are then emailed an invite), and you will be told which. Use it instead of asking in words which time suits them.',
    inputSchema: objectSchema<
      Omit<CreateInput, 'start' | 'end'> & {
        slots: { start: string; end: string; note?: string }[];
      }
    >(
      {
        title: FIELDS.title,
        slots: {
          type: 'array',
          description: `The times to pick from, soonest first (1 to ${MAX_OFFERED})`,
          items: {
            type: 'object',
            properties: {
              start: TIME('Start'),
              end: TIME('End'),
              note: {
                type: 'string',
                description:
                  'Why this one, in a few words, e.g. "Before her 11:00"',
                maxLength: 80,
              },
            },
            required: ['start', 'end'],
            additionalProperties: false,
          },
          minItems: 1,
          maxItems: MAX_OFFERED,
        },
        description: FIELDS.description,
        location: FIELDS.location,
        attendees: FIELDS.attendees,
      },
      ['title', 'slots'],
    ),
  })
  offerTimes(
    input: Omit<CreateInput, 'start' | 'end'> & {
      slots: { start: string; end: string; note?: string }[];
    },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('calendar_offer_times', ctx, async () => {
      if (!input.slots?.length || input.slots.length > MAX_OFFERED)
        throw new CalendarInputError(
          `Offer between 1 and ${MAX_OFFERED} times.`,
        );
      const slots: OfferedTime[] = input.slots.map((slot, i) => {
        checkSpan(slot.start, slot.end);
        if (DATE_ONLY.test(slot.start))
          throw new CalendarInputError(
            'Offer times of day, not whole days: use calendar_create_event for an all-day event.',
          );
        const note = slot.note?.trim();
        return {
          id: String(i + 1),
          start: slot.start,
          end: slot.end,
          ...(note && { note }),
        };
      });
      const reply = currentReply();
      const attendees = [
        ...new Set((input.attendees ?? []).map((a) => a.trim())),
      ].filter(Boolean);
      // The busy times around them, only for an agent that may see them.
      const mayLook = await this.grants.allows(
        reply.userId,
        reply.agentId,
        'calendar_busy_times',
      );
      let busy: OfferInput['busy'] = null;
      if (mayLook) {
        const times = slots.flatMap((s) => [
          Date.parse(s.start),
          Date.parse(s.end),
        ]);
        const range = {
          from: new Date(Math.min(...times) - AROUND_MS).toISOString(),
          to: new Date(Math.max(...times) + AROUND_MS).toISOString(),
        };
        if (
          Date.parse(range.to) - Date.parse(range.from) >
          MAX_RANGE_DAYS * 86_400_000
        )
          throw new CalendarInputError(
            `Offer times within ${MAX_RANGE_DAYS} days of each other.`,
          );
        const calendars = await this.calendar.busyOf(
          reply.userId,
          range,
          attendees,
          ctx.signal,
        );
        busy = {
          you: calendars.primary ?? [],
          them: Object.fromEntries(attendees.map((a) => [a, calendars[a]])),
        };
      }
      const offer: OfferInput = {
        title: input.title,
        ...(input.description && { description: input.description }),
        ...(input.location && { location: input.location }),
        ...(attendees.length && { attendees }),
        slots,
        busy,
        ...(reply.timeZone && { timeZone: reply.timeZone }),
      };
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'calendar_offer_times',
        input: offer,
        title: `Pick a time for “${input.title}”`,
        detail: [
          ...slots.map(
            (s) =>
              `${describeWhen(s.start, s.end, reply.timeZone)}${s.note ? ` (${s.note})` : ''}`,
          ),
          attendees.length && `Invites emailed to: ${attendees.join(', ')}`,
        ]
          .filter(Boolean)
          .join('\n'),
      });
    });
  }

  @AgentFunction({
    name: 'calendar_update_event',
    description:
      'Asks the user to approve changing an event on their Google Calendar (by its id, from calendar_list_events): only the fields given change. It answers "pending": the change is made once they approve (guests are told), and you will be told the outcome.',
    inputSchema: objectSchema<EventFields & { eventId: string }>(
      {
        eventId: {
          type: 'string',
          description: 'The event id from calendar_list_events',
          maxLength: 1024,
        },
        ...FIELDS,
      },
      ['eventId'],
    ),
  })
  updateEvent(
    { eventId, ...changes }: EventFields & { eventId: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('calendar_update_event', ctx, async () => {
      if (Object.keys(changes).length === 0)
        throw new CalendarInputError('Say what to change.');
      for (const value of [changes.start, changes.end])
        if (value !== undefined) checkTime(value);
      const reply = currentReply();
      const event = await this.found(reply.userId, eventId, ctx.signal);
      checkSpan(changes.start ?? event.start, changes.end ?? event.end);
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'calendar_update_event',
        input: { eventId, changes },
        title: `Change “${event.title}”`,
        detail: describeChanges(event, changes, reply.timeZone),
      });
    });
  }

  @AgentFunction({
    name: 'calendar_delete_event',
    description:
      'Asks the user to approve deleting an event from their Google Calendar (by its id, from calendar_list_events). It answers "pending": it is deleted once they approve (guests are told), and you will be told the outcome.',
    inputSchema: objectSchema<{ eventId: string }>(
      {
        eventId: {
          type: 'string',
          description: 'The event id from calendar_list_events',
          maxLength: 1024,
        },
      },
      ['eventId'],
    ),
  })
  deleteEvent({ eventId }: { eventId: string }, ctx: AgentFunctionContext) {
    return this.runner.run('calendar_delete_event', ctx, async () => {
      const reply = currentReply();
      const event = await this.found(reply.userId, eventId, ctx.signal);
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'calendar_delete_event',
        input: { eventId },
        title: `Delete “${event.title}”`,
        detail: describeEvent(event, reply.timeZone),
      });
    });
  }

  private async found(userId: string, eventId: string, signal?: AbortSignal) {
    const event = await this.calendar.getEvent(userId, eventId, signal);
    if (!event)
      throw new CalendarInputError(
        `There's no event with id ${eventId}: look it up with calendar_list_events.`,
      );
    return event;
  }
}

function checkTime(value: string): void {
  if (
    !(DATE_ONLY.test(value) || DATE_TIME.test(value)) ||
    Number.isNaN(Date.parse(value))
  ) {
    throw new CalendarInputError(
      `"${value}" isn't a time I can use: give ISO 8601 with the UTC offset (2026-12-04T15:00:00+01:00), or YYYY-MM-DD for all day.`,
    );
  }
}

/** A start and end of the same kind, the end after the start. */
function checkSpan(start: string, end: string): void {
  checkTime(start);
  checkTime(end);
  if (DATE_ONLY.test(start) !== DATE_ONLY.test(end))
    throw new CalendarInputError(
      'Give both start and end as dates (all day) or both as times.',
    );
  if (Date.parse(end) <= Date.parse(start))
    throw new CalendarInputError('The end must be after the start.');
}

function checkRange(from: string, to: string) {
  checkSpan(from, to);
  if (Date.parse(to) - Date.parse(from) > MAX_RANGE_DAYS * 86_400_000)
    throw new CalendarInputError(
      `Look at most ${MAX_RANGE_DAYS} days at a time.`,
    );
  return { from, to };
}

/** "Thu 4 Dec, 15:00–15:30", in the user's time zone; all-day events by date. */
export function describeWhen(
  start: string,
  end: string,
  timeZone = 'UTC',
): string {
  const zone = validZone(timeZone);
  if (DATE_ONLY.test(start)) {
    const day = (d: string) =>
      new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
        timeZone: 'UTC',
      }).format(new Date(`${d}T00:00:00Z`));
    const last = new Date(Date.parse(`${end}T00:00:00Z`) - 86_400_000)
      .toISOString()
      .slice(0, 10);
    return last === start
      ? `${day(start)}, all day`
      : `${day(start)} – ${day(last)}, all day`;
  }
  const date = (d: Date) =>
    new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      timeZone: zone,
    }).format(d);
  const time = (d: Date) =>
    new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      timeZone: zone,
    }).format(d);
  const a = new Date(start);
  const b = new Date(end);
  return date(a) === date(b)
    ? `${date(a)}, ${time(a)}–${time(b)}`
    : `${date(a)}, ${time(a)} – ${date(b)}, ${time(b)}`;
}

function validZone(timeZone: string): string {
  try {
    new Intl.DateTimeFormat('en-GB', { timeZone });
    return timeZone;
  } catch {
    return 'UTC';
  }
}

/** What the user approves: when, what, where, who's invited. */
export function describeEvent(
  e: Pick<CalendarEvent, 'title' | 'start' | 'end' | 'location'> & {
    attendees?: (string | { email: string })[];
  },
  timeZone?: string,
): string {
  const guests = e.attendees?.map((a) => (typeof a === 'string' ? a : a.email));
  return [
    `${e.title} · ${describeWhen(e.start, e.end, timeZone)}`,
    e.location && `Where: ${e.location}`,
    guests?.length && `Invites emailed to: ${guests.join(', ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function describeChanges(
  event: CalendarEvent,
  changes: EventFields,
  timeZone?: string,
): string {
  const lines = [
    `${event.title} · ${describeWhen(event.start, event.end, timeZone)}`,
  ];
  if (changes.start !== undefined || changes.end !== undefined)
    lines.push(
      `Move to: ${describeWhen(changes.start ?? event.start, changes.end ?? event.end, timeZone)}`,
    );
  if (changes.title !== undefined) lines.push(`Rename to: ${changes.title}`);
  if (changes.location !== undefined)
    lines.push(`Where: ${changes.location || '(none)'}`);
  if (changes.description !== undefined) lines.push('Update the notes');
  if (changes.attendees !== undefined)
    lines.push(
      `Guests: ${changes.attendees.join(', ') || '(none)'} (they're emailed)`,
    );
  if (event.attendees?.length && !changes.attendees)
    lines.push('Guests are told about the change.');
  return lines.join('\n');
}
