import type { Integration } from '../integration.js';

/**
 * The user's Google Calendar, through their Google connection, and what a
 * person can let an agent do with it, each on its own. Every change still
 * asks the user before it happens.
 */
export const GOOGLE_CALENDAR = {
  key: 'google_calendar',
  name: 'Google Calendar',
  category: 'calendar',
  provider: 'google',
  scopes: ['https://www.googleapis.com/auth/calendar.events'],
  permissions: [
    {
      key: 'view',
      label: 'See events',
      tools: ['calendar_list_events', 'calendar_busy_times'],
    },
    {
      key: 'create',
      label: 'Add events',
      // Offering times to pick from ends in adding the one picked.
      tools: ['calendar_create_event', 'calendar_offer_times'],
    },
    // Changing or deleting an event means finding it first.
    {
      key: 'update',
      label: 'Change events',
      tools: ['calendar_update_event'],
      requires: ['view'],
    },
    {
      key: 'delete',
      label: 'Delete events',
      tools: ['calendar_delete_event'],
      requires: ['view'],
    },
  ],
} as const satisfies Integration;
