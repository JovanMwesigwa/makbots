import type { Integration } from '../integration.js';

/**
 * The user's Gmail, through their Google connection: sending only (Google's
 * gmail.send scope can't read the mailbox). Every email asks the user before
 * it's sent.
 */
export const GMAIL = {
  key: 'gmail',
  name: 'Gmail',
  category: 'email',
  provider: 'google',
  scopes: ['https://www.googleapis.com/auth/gmail.send'],
  permissions: [
    { key: 'send', label: 'Send email', tools: ['gmail_send_email'] },
  ],
} as const satisfies Integration;
