import { GOOGLE_CALENDAR } from './google-calendar/google-calendar.integration.js';
import { permissionsOf, toolsFor, withRequired } from './integration.js';

describe('integration permissions', () => {
  it('adds what a permission needs, in order, and refuses unknown ones', () => {
    expect(withRequired(GOOGLE_CALENDAR, ['delete', 'create'])).toEqual([
      'view',
      'create',
      'delete',
    ]);
    expect(withRequired(GOOGLE_CALENDAR, ['create'])).toEqual(['create']);
    expect(withRequired(GOOGLE_CALENDAR, [])).toEqual([]);
    expect(withRequired(GOOGLE_CALENDAR, ['view', 'everything'])).toBeNull();
  });

  it('turns permissions into tools and back', () => {
    const tools = toolsFor(GOOGLE_CALENDAR, ['view', 'update']);
    expect(tools).toEqual([
      'calendar_list_events',
      'calendar_busy_times',
      'calendar_update_event',
    ]);
    expect(permissionsOf(GOOGLE_CALENDAR, tools)).toEqual(['view', 'update']);
    // Half a permission's tools isn't that permission.
    expect(permissionsOf(GOOGLE_CALENDAR, ['calendar_list_events'])).toEqual(
      [],
    );
  });
});
