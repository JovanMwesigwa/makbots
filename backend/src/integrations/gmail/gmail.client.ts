import { Injectable } from '@nestjs/common';
import { ConnectionsService } from '../connections/connections.service.js';
import { IntegrationApiError } from '../integration-tools.js';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TIMEOUT_MS = 15_000;

/** An email to send: plain text, from the connected account. */
export type EmailFields = {
  to: string[];
  cc?: string[];
  bcc?: string[];
  subject: string;
  body: string;
};

/** Gmail's API answered with an error. */
export class GmailApiError extends IntegrationApiError {}

/**
 * The user's Gmail, through the API with their connection's token
 * (ConnectionsService): sending as them. Every call is for one user: agents
 * only ever send from the account of the person they're acting for.
 */
@Injectable()
export class Gmail {
  constructor(private readonly connections: ConnectionsService) {}

  /** Sends the email from the user's account; Gmail keeps it in their Sent folder. */
  async send(
    userId: string,
    email: EmailFields,
    signal?: AbortSignal,
  ): Promise<{ id: string; threadId: string }> {
    const token = await this.connections.accessToken(userId, 'google');
    const res = await fetch(`${API}/messages/send`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        raw: Buffer.from(mimeOf(email)).toString('base64url'),
      }),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as {
      id?: string;
      threadId?: string;
      error?: { message?: string };
    };
    if (!res.ok || !body.id) {
      if (res.status === 403)
        throw new GmailApiError(
          403,
          "Gmail doesn't allow sending from this account: the user can connect Gmail again on the Apps page.",
        );
      throw new GmailApiError(
        res.status,
        `Gmail couldn't send it (${res.status}${body.error?.message ? `: ${body.error.message}` : ''}).`,
      );
    }
    return { id: body.id, threadId: body.threadId ?? body.id };
  }
}

/**
 * The email as RFC 5322 text, as Gmail's `raw` takes it: UTF-8 plain text
 * (base64, so any language and line length goes through), the subject
 * encoded as RFC 2047. Bcc is read and dropped by Gmail. Callers check
 * there are no line breaks in the headers (tools.ts).
 */
export function mimeOf(email: EmailFields): string {
  const headers = [
    `To: ${email.to.join(', ')}`,
    email.cc?.length && `Cc: ${email.cc.join(', ')}`,
    email.bcc?.length && `Bcc: ${email.bcc.join(', ')}`,
    `Subject: ${encodeHeader(email.subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
  ].filter(Boolean);
  const body =
    Buffer.from(email.body.replace(/\r?\n/g, '\r\n'), 'utf8')
      .toString('base64')
      .match(/.{1,76}/g)
      ?.join('\r\n') ?? '';
  return `${headers.join('\r\n')}\r\n\r\n${body}`;
}

/** ASCII as is; anything else as an RFC 2047 encoded word. */
function encodeHeader(value: string): string {
  // eslint-disable-next-line no-control-regex
  return /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, 'utf8').toString('base64')}?=`;
}
