import { Injectable } from '@nestjs/common';
import { ConnectionsService } from '../connections/connections.service.js';
import { IntegrationApiError } from '../integration-tools.js';

const API = 'https://www.googleapis.com/calendar/v3';
/** The user's main calendar. */
const CALENDAR = 'primary';
const TIMEOUT_MS = 10_000;
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** An event as agents see it. */
export interface CalendarEvent {
  id: string;
  title: string;
  /** ISO date-time with offset, or YYYY-MM-DD for an all-day event. */
  start: string;
  /** Exclusive: the day after, for an all-day event. */
  end: string;
  allDay: boolean;
  location?: string;
  description?: string;
  attendees?: { email: string; response?: string }[];
  organizer?: string;
  link?: string;
}

export type EventFields = {
  title?: string;
  start?: string;
  end?: string;
  description?: string;
  location?: string;
  attendees?: string[];
};

interface GoogleEvent {
  id: string;
  status?: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { date?: string; dateTime?: string };
  end?: { date?: string; dateTime?: string };
  attendees?: { email: string; responseStatus?: string; self?: boolean }[];
  organizer?: { email?: string };
}

/** Google Calendar's API answered with an error. */
export class CalendarApiError extends IntegrationApiError {}

/**
 * The user's Google Calendar (their primary calendar), through the API with
 * their connection's token (ConnectionsService). Every call is for one user:
 * agents only ever touch the calendar of the person they're acting for.
 */
@Injectable()
export class GoogleCalendar {
  constructor(private readonly connections: ConnectionsService) {}

  /** Events between two times, soonest first, recurring ones expanded. */
  async listEvents(
    userId: string,
    q: { from: string; to: string; query?: string; max?: number },
    signal?: AbortSignal,
  ): Promise<{ timeZone: string; events: CalendarEvent[] }> {
    const url = new URL(`${API}/calendars/${CALENDAR}/events`);
    url.searchParams.set('timeMin', new Date(q.from).toISOString());
    url.searchParams.set('timeMax', new Date(q.to).toISOString());
    url.searchParams.set('singleEvents', 'true');
    url.searchParams.set('orderBy', 'startTime');
    url.searchParams.set('maxResults', String(q.max ?? 50));
    if (q.query) url.searchParams.set('q', q.query);
    const body = await this.call<{ timeZone?: string; items?: GoogleEvent[] }>(
      userId,
      url,
      { signal },
    );
    return {
      timeZone: body.timeZone ?? 'UTC',
      events: (body.items ?? [])
        .filter((e) => e.status !== 'cancelled')
        .map(toEvent),
    };
  }

  /** When the user is busy between two times (free/busy: no event details). */
  async busy(
    userId: string,
    q: { from: string; to: string },
    signal?: AbortSignal,
  ): Promise<{ busy: { start: string; end: string }[] }> {
    const calendars = await this.busyOf(userId, q, [], signal);
    return { busy: calendars[CALENDAR] ?? [] };
  }

  /**
   * Busy times of the user's calendar ("primary") and of other people's
   * (by email), for those the user's account may see: null for the ones it
   * can't (Google says so per calendar).
   */
  async busyOf(
    userId: string,
    q: { from: string; to: string },
    people: string[],
    signal?: AbortSignal,
  ): Promise<Record<string, { start: string; end: string }[] | null>> {
    const body = await this.call<{
      calendars?: Record<
        string,
        { busy?: { start: string; end: string }[]; errors?: unknown[] }
      >;
    }>(userId, new URL(`${API}/freeBusy`), {
      method: 'POST',
      body: {
        timeMin: new Date(q.from).toISOString(),
        timeMax: new Date(q.to).toISOString(),
        items: [{ id: CALENDAR }, ...people.map((id) => ({ id }))],
      },
      signal,
    });
    const out: Record<string, { start: string; end: string }[] | null> = {};
    for (const id of [CALENDAR, ...people]) {
      const calendar = body.calendars?.[id];
      out[id] =
        !calendar || calendar.errors?.length ? null : (calendar.busy ?? []);
    }
    return out;
  }

  /** One event, or null if there's no such event (or it's deleted). */
  async getEvent(
    userId: string,
    eventId: string,
    signal?: AbortSignal,
  ): Promise<CalendarEvent | null> {
    try {
      const event = await this.call<GoogleEvent>(
        userId,
        new URL(
          `${API}/calendars/${CALENDAR}/events/${encodeURIComponent(eventId)}`,
        ),
        { signal },
      );
      return event.status === 'cancelled' ? null : toEvent(event);
    } catch (error) {
      if (isGone(error)) return null;
      throw error;
    }
  }

  /**
   * Creates an event with the id given (lowercase hex works), so running it
   * twice (a retried step) finds the first one instead of making another.
   * Guests are emailed an invite.
   */
  async createEvent(
    userId: string,
    id: string,
    fields: EventFields & { title: string; start: string; end: string },
  ): Promise<CalendarEvent> {
    const url = new URL(`${API}/calendars/${CALENDAR}/events`);
    url.searchParams.set(
      'sendUpdates',
      fields.attendees?.length ? 'all' : 'none',
    );
    try {
      return toEvent(
        await this.call<GoogleEvent>(userId, url, {
          method: 'POST',
          body: { id, ...toGoogle(fields) },
        }),
      );
    } catch (error) {
      if (error instanceof CalendarApiError && error.status === 409) {
        const existing = await this.getEvent(userId, id);
        if (existing) return existing;
      }
      throw error;
    }
  }

  /** Changes only the fields given; guests hear about it. */
  async updateEvent(
    userId: string,
    eventId: string,
    fields: EventFields,
  ): Promise<CalendarEvent> {
    const url = new URL(
      `${API}/calendars/${CALENDAR}/events/${encodeURIComponent(eventId)}`,
    );
    url.searchParams.set('sendUpdates', 'all');
    return toEvent(
      await this.call<GoogleEvent>(userId, url, {
        method: 'PATCH',
        body: toGoogle(fields),
      }),
    );
  }

  /** Deletes it (guests are told); already gone counts as done. */
  async deleteEvent(userId: string, eventId: string): Promise<void> {
    const url = new URL(
      `${API}/calendars/${CALENDAR}/events/${encodeURIComponent(eventId)}`,
    );
    url.searchParams.set('sendUpdates', 'all');
    try {
      await this.call(userId, url, { method: 'DELETE' });
    } catch (error) {
      if (!isGone(error)) throw error;
    }
  }

  private async call<T>(
    userId: string,
    url: URL,
    init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
  ): Promise<T> {
    const token = await this.connections.accessToken(userId, 'google');
    const signal = init.signal
      ? AbortSignal.any([init.signal, AbortSignal.timeout(TIMEOUT_MS)])
      : AbortSignal.timeout(TIMEOUT_MS);
    const res = await fetch(url, {
      method: init.method ?? 'GET',
      headers: {
        authorization: `Bearer ${token}`,
        ...(init.body !== undefined && { 'content-type': 'application/json' }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal,
    });
    if (res.status === 204) return undefined as T;
    const body = (await res.json().catch(() => ({}))) as T & {
      error?: { message?: string };
    };
    if (!res.ok) {
      throw new CalendarApiError(
        res.status,
        `Google Calendar answered ${res.status}${body.error?.message ? `: ${body.error.message}` : ''}`,
      );
    }
    return body;
  }
}

const isGone = (error: unknown) =>
  error instanceof CalendarApiError &&
  (error.status === 404 || error.status === 410);

/** An all-day date ("2026-12-04") or a moment ("2026-12-04T15:00:00+01:00"). */
const when = (value: string) =>
  DATE_ONLY.test(value) ? { date: value } : { dateTime: value };

function toGoogle(fields: EventFields) {
  return {
    ...(fields.title !== undefined && { summary: fields.title }),
    ...(fields.description !== undefined && {
      description: fields.description,
    }),
    ...(fields.location !== undefined && { location: fields.location }),
    ...(fields.start !== undefined && { start: when(fields.start) }),
    ...(fields.end !== undefined && { end: when(fields.end) }),
    ...(fields.attendees !== undefined && {
      attendees: fields.attendees.map((email) => ({ email })),
    }),
  };
}

function toEvent(e: GoogleEvent): CalendarEvent {
  const allDay = Boolean(e.start?.date);
  return {
    id: e.id,
    title: e.summary ?? '(no title)',
    start: e.start?.dateTime ?? e.start?.date ?? '',
    end: e.end?.dateTime ?? e.end?.date ?? '',
    allDay,
    ...(e.location && { location: e.location }),
    // Long descriptions (agendas, call links) are cut: the model only needs the gist.
    ...(e.description && { description: e.description.slice(0, 500) }),
    ...(e.attendees?.length && {
      attendees: e.attendees
        .filter((a) => !a.self)
        .map((a) => ({ email: a.email, response: a.responseStatus })),
    }),
    ...(e.organizer?.email && { organizer: e.organizer.email }),
    ...(e.htmlLink && { link: e.htmlLink }),
  };
}
