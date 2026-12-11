import { Injectable, type OnModuleInit } from '@nestjs/common';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { Slack } from './slack.client.js';
import { slackText } from './slack-text.js';
import { checkPost, describePost, type SlackPost } from './slack.tools.js';

/**
 * What posting does once approved, from the Slack of the person who was
 * asked (requestedFor). The agent must still have access when it runs. The
 * user may reword it as they approve. A message can't be unsent, so it runs
 * at most once.
 */
@Injectable()
export class SlackActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly slack: Slack,
  ) {}

  onModuleInit() {
    this.approvals.registerExternal(
      'slack_send_message',
      async (row) => {
        if (
          !(await this.grants.allows(
            row.requestedForId,
            row.agentId,
            'slack_send_message',
          ))
        )
          throw new Error(
            "The agent no longer has access to this Slack, so it wasn't posted. Calling it again asks the user for access.",
          );
        const post = row.input as unknown as SlackPost;
        const sent = await this.slack.post(row.requestedForId, {
          channel: post.channelId,
          text: slackText(post.text),
          thread: post.thread,
        });
        return { posted: { ...sent, channel: post.channel } };
      },
      {
        atMostOnce: true,
        // Posted without asking under "Always allow" (the user's choice for this agent).
        routine: true,
        edit: (row, { body }) => {
          if (body === undefined) throw new Error('Only its text can change.');
          const post = checkPost({
            ...(row.input as unknown as SlackPost),
            text: body,
          });
          return { input: post, detail: describePost(post) };
        },
      },
    );
  }
}
