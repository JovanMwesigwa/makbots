import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ApprovalsService,
  type ApprovalEdit,
  type ApprovalRow,
} from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { GoogleCalendar, type EventFields } from './google-calendar.client.js';
import { describeEvent } from './google-calendar.tools.js';

/** The approval's stored input for each calendar change (what the tools asked). */
export type CreateInput = EventFields & {
  title: string;
  start: string;
  end: string;
};
export type UpdateInput = { eventId: string; changes: EventFields };
export type DeleteInput = { eventId: string };

/** A time offered to the user, as stored ("1", "2"…). */
export type OfferedTime = {
  id: string;
  start: string;
  end: string;
  note?: string;
};
type Busy = { start: string; end: string }[];

/** Times offered for one event, the user's pick, and the busy times around them (shown if the agent may see them). */
export type OfferInput = Omit<CreateInput, 'start' | 'end'> & {
  slots: OfferedTime[];
  /** The user's busy times, and their guests' where Google shows them; null without the view permission. */
  busy: { you: Busy; them: Record<string, Busy | null> } | null;
  /** The id of the time picked, once approved. */
  chosen?: string;
  /** The user's time zone, for describing the time picked. */
  timeZone?: string;
};

/** The event the picked time makes. */
export function eventOf(offer: OfferInput, slot: OfferedTime): CreateInput {
  return {
    title: offer.title,
    start: slot.start,
    end: slot.end,
    ...(offer.description && { description: offer.description }),
    ...(offer.location && { location: offer.location }),
    ...(offer.attendees?.length && { attendees: offer.attendees }),
  };
}

/**
 * What the calendar changes do once approved, on the calendar of the person
 * who was asked (requestedFor), registered with ApprovalsService. The agent
 * must still have access when it runs: taking it away after the agent asked
 * stops the change. Each is safe to repeat: a create uses an id made from
 * the approval's, so a second run finds the first event; updates set the
 * same fields again; deleting what's gone is done.
 */
@Injectable()
export class GoogleCalendarActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly calendar: GoogleCalendar,
  ) {}

  onModuleInit() {
    this.register('calendar_create_event', async (row) => {
      const input = row.input as unknown as CreateInput;
      const event = await this.calendar.createEvent(
        row.requestedForId,
        eventIdFor(row.id),
        input,
      );
      return { created: event };
    });
    // The user picked one of the times offered (decide's `choice`).
    this.register(
      'calendar_offer_times',
      async (row) => {
        const offer = row.input as unknown as OfferInput;
        const slot = offer.slots.find((s) => s.id === offer.chosen);
        if (!slot) throw new Error('No time was picked, so nothing was added.');
        const event = await this.calendar.createEvent(
          row.requestedForId,
          eventIdFor(row.id),
          eventOf(offer, slot),
        );
        return { created: event, chosen: slot.id };
      },
      (row, { choice }) => {
        const offer = row.input as unknown as OfferInput;
        const slot = offer.slots.find((s) => s.id === choice);
        if (!slot) throw new Error('Pick one of the times offered.');
        return {
          input: { ...offer, chosen: slot.id },
          detail: describeEvent(eventOf(offer, slot), offer.timeZone),
        };
      },
    );
    this.register('calendar_update_event', async (row) => {
      const { eventId, changes } = row.input as unknown as UpdateInput;
      const event = await this.calendar.updateEvent(
        row.requestedForId,
        eventId,
        changes,
      );
      return { updated: event };
    });
    this.register('calendar_delete_event', async (row) => {
      const { eventId } = row.input as unknown as DeleteInput;
      await this.calendar.deleteEvent(row.requestedForId, eventId);
      return { deleted: eventId };
    });
  }

  private register(
    name: string,
    run: (row: ApprovalRow) => Promise<unknown>,
    edit?: (
      row: ApprovalRow,
      edit: ApprovalEdit,
    ) => { input: unknown; detail: string },
  ) {
    this.approvals.registerExternal(
      name,
      async (row) => {
        if (!(await this.grants.allows(row.requestedForId, row.agentId, name)))
          throw new Error(
            "The agent no longer has access to this calendar, so it wasn't done. Calling it again asks the user for access.",
          );
        return run(row);
      },
      // Adding, moving and deleting events are routine ("Always allow" skips
      // the ask); offering times needs the user to pick one, so it always asks.
      { edit, routine: !edit },
    );
  }
}

/**
 * A Google event id from the approval's UUID: Google takes 5–1024 characters
 * of 0-9 and a-v, and a UUID's hex digits are among them.
 */
export function eventIdFor(approvalId: string): string {
  return approvalId.replace(/-/g, '').toLowerCase();
}
