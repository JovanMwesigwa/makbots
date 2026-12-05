import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { Gmail, type EmailFields } from './gmail.client.js';
import { checkEmail, describeEmail } from './gmail.tools.js';

/**
 * What sending does once approved, from the account of the person who was
 * asked (requestedFor), registered with ApprovalsService. The agent must
 * still have access when it runs. The user may edit the body as they approve. An email can't be unsent or made safe to
 * repeat, so it runs at most once: claimed before it's sent.
 */
@Injectable()
export class GmailActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly gmail: Gmail,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'gmail_send_email',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'gmail_send_email',
          ))
        )
          throw new Error(
            "The agent no longer has access to this Gmail, so it wasn't sent. Calling it again asks the user for access.",
          );
        const email = row.input as unknown as EmailFields;
        const sent = await this.gmail.send(row.requestedForId, email);
        return { sent: { ...sent, to: email.to, subject: email.subject } };
      },
      {
        atMostOnce: true,
        // Sent without asking under "Always allow" (the user's choice for this agent).
        routine: true,
        // The user can reword it before sending (the chat's draft): checked again.
        edit: (row, { body }) => {
          if (body === undefined) throw new Error('Only its text can change.');
          const email = checkEmail({
            ...(row.input as unknown as EmailFields),
            body,
          });
          return { input: email, detail: describeEmail(email) };
        },
      },
    );
  }
}
