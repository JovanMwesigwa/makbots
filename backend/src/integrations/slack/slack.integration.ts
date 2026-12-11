import type { Integration } from '../integration.js';

/**
 * The user's Slack workspace, through their own Slack app (its bot, their keys):
 * reading channels and threads the app can see, and posting, which asks the
 * user first (or not, under "Always allow"). Talking to an agent from Slack
 * (direct messages, @mentions) is set up beside it (slack-chat.service.ts).
 */
export const SLACK = {
  key: 'slack',
  name: 'Slack',
  category: 'chat',
  provider: 'slack',
  // The bot's scopes are in the app's manifest, which the user installs.
  scopes: [],
  about: 'Channels, threads and direct messages in the user’s Slack workspace.',
  permissions: [
    {
      key: 'read',
      label: 'See channels and messages',
      tools: ['slack_list_channels', 'slack_read_channel', 'slack_read_thread'],
    },
    {
      key: 'send',
      label: 'Post messages',
      tools: ['slack_send_message'],
    },
  ],
} as const satisfies Integration;
