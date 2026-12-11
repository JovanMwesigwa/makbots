import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import { Slack, tsOf } from './slack.client.js';

const CHANNEL_PROP = {
  type: 'string',
  description:
    'The channel, e.g. "#eng" (slack_list_channels lists them), or a person for a direct message, e.g. "@ada" or their email',
  maxLength: 120,
} satisfies ToolProp;

const THREAD_PROP = (what: string) =>
  ({
    type: 'string',
    description: `${what}: its "ts" (e.g. "1712345678.123456", from slack_read_channel) or its link`,
    maxLength: 300,
  }) satisfies ToolProp;

/** What's posted, as approved. */
export type SlackPost = {
  /** Slack's id for where it goes, and its name as people read it. */
  channelId: string;
  channel: string;
  text: string;
  thread?: string;
};

/** The message as it will be posted: text checked. */
export function checkPost(post: SlackPost): SlackPost {
  const text = post.text.trim();
  if (!text) throw new ToolInputError('The message is empty.');
  if (text.length > 8_000)
    throw new ToolInputError(
      'The message is too long (8,000 characters at most).',
    );
  return { ...post, text };
}

/** The approval card's line. */
export const describePost = (post: SlackPost) =>
  `${post.channel}${post.thread ? ' (in a thread)' : ''}: ${post.text}`;

/**
 * The agent functions for the user's Slack: reading channels and threads
 * the user's Slack app can see, and posting, which asks the user first (unless
 * they chose "Always allow" for the agent).
 */
@Injectable()
@Can.Anyone()
export class SlackTools {
  constructor(
    private readonly slack: Slack,
    private readonly runner: IntegrationTools,
    private readonly approvals: ApprovalsService,
  ) {}

  @AgentFunction({
    name: 'slack_list_channels',
    description:
      "Lists the channels in the user's Slack that their own Slack app can see: public ones, and private ones it was added to. Busiest first.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  listChannels(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('slack_list_channels', ctx, () =>
      this.slack.channels(currentReply().userId, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'slack_read_channel',
    description:
      "Reads the latest messages in a Slack channel (or a direct message), oldest first, with who wrote each and whether it has a thread. Joins a public channel if the app isn't in it yet.",
    inputSchema: objectSchema<{
      channel: string;
      limit?: number;
      before?: string;
    }>(
      {
        channel: CHANNEL_PROP,
        limit: {
          type: 'integer',
          description: 'How many, at most 100 (20 by default)',
        },
        before: THREAD_PROP('Only messages before this one'),
      },
      ['channel'],
    ),
  })
  readChannel(
    input: { channel: string; limit?: number; before?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('slack_read_channel', ctx, () =>
      this.slack.history(
        currentReply().userId,
        {
          channel: input.channel,
          limit: input.limit,
          ...(input.before && { before: tsOf(input.before) }),
        },
        ctx.signal,
      ),
    );
  }

  @AgentFunction({
    name: 'slack_read_thread',
    description: 'Reads a Slack thread: its first message and every reply.',
    inputSchema: objectSchema<{ channel: string; thread: string }>(
      {
        channel: CHANNEL_PROP,
        thread: THREAD_PROP("The thread's first message"),
      },
      ['channel', 'thread'],
    ),
  })
  readThread(
    input: { channel: string; thread: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('slack_read_thread', ctx, () =>
      this.slack.thread(currentReply().userId, input, ctx.signal),
    );
  }

  @AgentFunction({
    name: 'slack_send_message',
    description:
      'Asks the user to approve posting a message in Slack, from the user\'s own Slack app: in a channel, as a reply in a thread, or as a direct message to a person. Write it ready to post (Markdown is fine). It answers "pending": it\'s posted only once they approve, and you will be told the outcome.',
    inputSchema: objectSchema<{
      channel: string;
      text: string;
      thread?: string;
    }>(
      {
        channel: CHANNEL_PROP,
        text: {
          type: 'string',
          description: 'The message',
          maxLength: 8_000,
        },
        thread: THREAD_PROP("To reply in a thread, the thread's first message"),
      },
      ['channel', 'text'],
    ),
  })
  sendMessage(
    input: { channel: string; text: string; thread?: string },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('slack_send_message', ctx, async () => {
      const reply = currentReply();
      // Checked now, so the user approves a message that can be posted.
      const place = await this.slack.placeFor(
        reply.userId,
        input.channel,
        ctx.signal,
      );
      const post = checkPost({
        channelId: place.id,
        channel: place.name,
        text: input.text,
        ...(input.thread && { thread: tsOf(input.thread) }),
      });
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'slack_send_message',
        input: post,
        title: 'Post in Slack',
        detail: describePost(post),
      });
    });
  }
}
