import type { Integration } from '../integration.js';

/**
 * The user's Linear workspace, through the makbots Linear app, as them.
 * Seeing and changing are granted separately. Changes (new issues, status,
 * assignee, priority, comments) are made straight away: they show in
 * Linear's history and can be undone there.
 */
export const LINEAR = {
  key: 'linear',
  name: 'Linear',
  category: 'tasks',
  provider: 'linear',
  // Asked for when connecting (read, write); nothing to check per integration.
  scopes: [],
  about: 'Issues, projects and cycles in the user’s Linear workspace.',
  permissions: [
    {
      key: 'read',
      label: 'See issues, projects and cycles',
      tools: [
        'linear_list_teams',
        'linear_search_issues',
        'linear_read_issue',
        'linear_list_projects',
        'linear_list_cycles',
      ],
    },
    {
      key: 'write',
      label: 'Create and update issues, and comment',
      tools: ['linear_create_issue', 'linear_update_issue', 'linear_comment'],
      requires: ['read'],
    },
  ],
} as const satisfies Integration;
