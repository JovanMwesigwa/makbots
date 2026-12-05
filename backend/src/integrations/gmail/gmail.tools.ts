import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import type { EmailFields } from './gmail.client.js';

/** A plain address: no names, no line breaks (nothing that could add a header). */
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;
const MAX_RECIPIENTS = 50;
/** How much of the body the approval card shows. */
const PREVIEW_CHARS = 1200;

const ADDRESSES = (who: string, minItems?: number) =>
  ({
    type: 'array',
    description: `${who}: email addresses. Only people the user named, or whose address you were given.`,
    items: { type: 'string', maxLength: 254 },
    maxItems: MAX_RECIPIENTS,
    ...(minItems && { minItems }),
  }) satisfies ToolProp;

/**
 * The agent functions for the user's Gmail: sending, as them. An agent gets
 * it when the person it's working for has granted it (GrantsService: send),
 * on their connected Google, run through IntegrationTools (no access: it's
 * asked for). Sending only asks (ApprovalsService): the email goes once the
 * user approves it in the chat, exactly as shown.
 */
@Injectable()
@Can.Anyone()
export class GmailTools {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'gmail_send_email',
    description:
      'Asks the user to approve sending an email from their Gmail, as them. Write it in their voice, ready to send. It answers "pending": it\'s sent only once they approve, exactly as written, and you will be told the outcome.',
    inputSchema: objectSchema<EmailFields>(
      {
        to: ADDRESSES('To', 1),
        cc: ADDRESSES('Cc'),
        bcc: ADDRESSES('Bcc'),
        subject: {
          type: 'string',
          description: 'The subject line',
          maxLength: 300,
        },
        body: {
          type: 'string',
          description:
            'The email, as plain text (no Markdown), with a sign-off',
          maxLength: 20_000,
        },
      },
      ['to', 'subject', 'body'],
    ),
  })
  sendEmail(input: EmailFields, ctx: AgentFunctionContext) {
    return this.runner.run('gmail_send_email', ctx, async () => {
      const email = checkEmail(input);
      return this.approvals.request(currentReply(), {
        toolCallId: ctx.toolCallId,
        toolName: 'gmail_send_email',
        input: email,
        title: 'Send an email',
        detail: describeEmail(email),
      });
    });
  }
}

/** The email as it will be sent: addresses checked, no empty lists. */
export function checkEmail(input: EmailFields): EmailFields {
  const list = (addresses?: string[]) => [
    ...new Set((addresses ?? []).map((a) => a.trim()).filter(Boolean)),
  ];
  const to = list(input.to);
  const cc = list(input.cc);
  const bcc = list(input.bcc);
  if (to.length === 0) throw new ToolInputError('Say who it goes to.');
  const bad = [...to, ...cc, ...bcc].filter((a) => !EMAIL.test(a));
  if (bad.length)
    throw new ToolInputError(
      `These aren't email addresses: ${bad.join(', ')}. Give plain addresses like ana@example.com.`,
    );
  if (to.length + cc.length + bcc.length > MAX_RECIPIENTS)
    throw new ToolInputError(`Send it to at most ${MAX_RECIPIENTS} people.`);
  const subject = input.subject.replace(/\s+/g, ' ').trim();
  if (!subject) throw new ToolInputError('Give it a subject.');
  if (!input.body.trim()) throw new ToolInputError('Write the email first.');
  return {
    to,
    ...(cc.length && { cc }),
    ...(bcc.length && { bcc }),
    subject,
    body: input.body.trim(),
  };
}

/** What the user approves: who gets it, the subject, and the email itself. */
export function describeEmail(email: EmailFields): string {
  const body =
    email.body.length > PREVIEW_CHARS
      ? `${email.body.slice(0, PREVIEW_CHARS)}…`
      : email.body;
  return [
    `To: ${email.to.join(', ')}`,
    email.cc?.length && `Cc: ${email.cc.join(', ')}`,
    email.bcc?.length && `Bcc: ${email.bcc.join(', ')}`,
    `Subject: ${email.subject}`,
    '',
    body,
  ]
    .filter((line) => line !== 0 && line !== undefined)
    .join('\n');
}
