import type { Integration } from '../integration.js';

/**
 * The user's GitHub, through the makbots GitHub App: read-only, and only
 * the repositories they chose when installing it. Nothing here changes
 * anything on GitHub, so nothing asks for approval.
 */
export const GITHUB = {
  key: 'github',
  name: 'GitHub',
  category: 'code',
  provider: 'github',
  // A GitHub App's permissions are set on the app, not asked for as scopes.
  scopes: [],
  permissions: [
    {
      key: 'code',
      label: 'See repositories and code',
      tools: [
        'github_list_repos',
        'github_read_file',
        'github_search_code',
        'github_list_commits',
      ],
    },
    {
      key: 'issues',
      label: 'See issues and pull requests',
      tools: [
        'github_list_issues',
        'github_read_issue',
        'github_read_pull_request',
      ],
      requires: ['code'],
    },
    {
      key: 'actions',
      label: 'See Actions runs',
      tools: ['github_list_runs'],
      requires: ['code'],
    },
  ],
} as const satisfies Integration;
