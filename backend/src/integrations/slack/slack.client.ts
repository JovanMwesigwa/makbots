import { Injectable } from '@nestjs/common';
import {
  ConnectionsService,
  NotConnectedError,
} from '../connections/connections.service.js';
import { IntegrationApiError, ToolInputError } from '../integration-tools.js';
import { readableText } from './slack-text.js';

export const SLACK_API = 'https://slack.com/api';
const TIMEOUT_MS = 15_000;
/** People's names are looked up again after this. */
const PEOPLE_TTL_MS = 5 * 60_000;
/** A message's text, at most. */
const MESSAGE_CHARS = 3_000;

/** A Slack id for a channel, group or direct message (C…, G…, D…). */
const CHANNEL_ID = /^[CGD][A-Z0-9]{6,}$/;
/** A Slack member id (U…, W…). */
const USER_ID = /^[UW][A-Z0-9]{6,}$/;

/** Slack said no: its error code (channel_not_found…). */
export class SlackError extends Error {
  constructor(
    readonly code: string,
    /** For missing_scope: the permission Slack wanted. */
    readonly needed?: string,
  ) {
    super(`Slack answered: ${code}${needed ? ` (needs ${needed})` : ''}`);
  }
}

interface SlackMessage {
  ts: string;
  user?: string;
  bot_id?: string;
  username?: string;
  subtype?: string;
  text?: string;
  thread_ts?: string;
  reply_count?: number;
  files?: { name?: string }[];
}

interface Channel {
  id: string;
  name: string;
  is_private: boolean;
  is_member: boolean;
  is_archived?: boolean;
  num_members?: number;
  topic?: { value?: string };
  purpose?: { value?: string };
}

/** A channel the agent names: "#eng", "eng", "@ada" (a direct message), or an id. */
export interface Place {
  id: string;
  /** As people read it: "#eng", or "@Ada" for a direct message. */
  name: string;
  /** A public channel: the app can join it to read or post. */
  joinable: boolean;
}

/**
 * Slack's Web API with the bot token of the user's install
 * (ConnectionsService). Channels and people are named as people name them;
 * answers are trimmed to what an agent needs.
 */
@Injectable()
export class Slack {
  private readonly people = new Map<
    string,
    { at: number; names: Map<string, string> }
  >();

  constructor(private readonly connections: ConnectionsService) {}

  /** The channels the app can see (public ones, and private ones it's in). */
  async channels(userId: string, signal?: AbortSignal) {
    const token = await this.token(userId);
    const list = await this.allChannels(token, signal).catch((e: unknown) =>
      this.fail(e),
    );
    return {
      channels: list
        .filter((c) => !c.is_archived)
        .sort((a, b) => (b.num_members ?? 0) - (a.num_members ?? 0))
        .map((c) => ({
          channel: `#${c.name}`,
          ...(c.is_private && { private: true }),
          members: c.num_members,
          ...(!c.is_member && {
            note: c.is_private
              ? 'The app is not in it'
              : 'The app joins it when you read or post',
          }),
          about:
            (c.topic?.value || c.purpose?.value || '').slice(0, 200) ||
            undefined,
        })),
    };
  }

  /** The latest messages in a channel (or direct message), oldest first. */
  async history(
    userId: string,
    q: { channel: string; limit?: number; before?: string },
    signal?: AbortSignal,
  ) {
    const token = await this.token(userId);
    const place = await this.place(token, q.channel, signal);
    const limit = Math.min(Math.max(q.limit ?? 20, 1), 100);
    const body = await this.inChannel(token, place, signal, () =>
      this.api<{ messages: SlackMessage[]; has_more?: boolean }>(
        token,
        'conversations.history',
        {
          channel: place.id,
          limit: String(limit),
          ...(q.before && { latest: q.before }),
        },
        signal,
      ),
    );
    const names = await this.names(userId, token, signal);
    return {
      channel: place.name,
      messages: body.messages
        .reverse()
        .map((m) => this.messageOf(m, names, true)),
      ...(body.has_more && {
        more: 'There are older messages: pass the first one\'s "ts" as "before".',
      }),
    };
  }

  /** A thread: its first message and the replies. */
  async thread(
    userId: string,
    q: { channel: string; thread: string },
    signal?: AbortSignal,
  ) {
    const token = await this.token(userId);
    const place = await this.place(token, q.channel, signal);
    const body = await this.inChannel(token, place, signal, () =>
      this.api<{ messages: SlackMessage[] }>(
        token,
        'conversations.replies',
        { channel: place.id, ts: tsOf(q.thread), limit: '100' },
        signal,
      ),
    );
    const names = await this.names(userId, token, signal);
    return {
      channel: place.name,
      messages: body.messages.map((m) => this.messageOf(m, names, false)),
    };
  }

  /** Where a message goes, checked before the user is asked. */
  async placeFor(userId: string, channel: string, signal?: AbortSignal) {
    return this.place(await this.token(userId), channel, signal);
  }

  /** Posts as the user's Slack app; answers with the message's link. */
  async post(
    userId: string,
    m: { channel: string; text: string; thread?: string },
    signal?: AbortSignal,
  ) {
    const token = await this.token(userId);
    const place = await this.place(token, m.channel, signal);
    const sent = await this.inChannel(token, place, signal, () =>
      this.send(token, place.id, m.text, m.thread, signal),
    );
    const link = await this.api<{ permalink?: string }>(
      token,
      'chat.getPermalink',
      { channel: place.id, message_ts: sent.ts },
      signal,
    ).catch(() => ({ permalink: undefined }));
    return { channel: place.name, ts: sent.ts, link: link.permalink };
  }

  /** Posts with a token already in hand (replies to the user's own messages). */
  send(
    token: string,
    channel: string,
    text: string,
    thread?: string | null,
    signal?: AbortSignal,
  ) {
    return this.api<{ ts: string }>(
      token,
      'chat.postMessage',
      {
        channel,
        text,
        ...(thread && { thread_ts: tsOf(thread) }),
        unfurl_links: 'false',
      },
      signal,
    );
  }

  /** One Web API call (https://api.slack.com/web). */
  async api<T>(
    token: string,
    method: string,
    params: Record<string, string>,
    signal?: AbortSignal,
  ): Promise<T> {
    const res = await fetch(`${SLACK_API}/${method}`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams(params),
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])
        : AbortSignal.timeout(TIMEOUT_MS),
    });
    if (res.status === 429)
      throw new IntegrationApiError(
        429,
        'Slack is limiting requests right now: try again in a minute.',
      );
    const body = (await res.json().catch(() => ({}))) as T & {
      ok?: boolean;
      error?: string;
      needed?: string;
    };
    if (body.ok) return body;
    throw new SlackError(body.error ?? `http_${res.status}`, body.needed);
  }

  // ---------- Helpers ----------

  private token(userId: string) {
    return this.connections.accessToken(userId, 'slack');
  }

  /**
   * Runs a call in a channel; a public channel the app isn't in yet is
   * joined first (Slack's "not_in_channel"). Slack's errors become what the
   * agent can act on.
   */
  private async inChannel<T>(
    token: string,
    place: Place,
    signal: AbortSignal | undefined,
    run: () => Promise<T>,
  ): Promise<T> {
    try {
      return await run();
    } catch (error) {
      if (
        error instanceof SlackError &&
        error.code === 'not_in_channel' &&
        place.joinable
      ) {
        await this.api(
          token,
          'conversations.join',
          { channel: place.id },
          signal,
        ).catch((e: unknown) => this.fail(e));
        return run().catch((e: unknown) => this.fail(e));
      }
      return this.fail(error);
    }
  }

  private fail(error: unknown): never {
    if (!(error instanceof SlackError)) throw error;
    switch (error.code) {
      case 'invalid_auth':
      case 'not_authed':
      case 'token_revoked':
      case 'account_inactive':
      case 'token_expired':
        throw new NotConnectedError('slack');
      case 'channel_not_found':
        throw new ToolInputError(
          "Slack can't find that channel (or the app isn't in it).",
        );
      case 'not_in_channel':
        throw new ToolInputError(
          "The user's Slack app isn't in that private channel: someone there can add it by mentioning it there (@its name) and choosing Add.",
        );
      case 'is_archived':
        throw new ToolInputError('That channel is archived.');
      case 'thread_not_found':
        throw new ToolInputError('There is no such thread in that channel.');
      case 'missing_scope':
        throw new IntegrationApiError(
          403,
          "The user's Slack app wasn't given that access: they can add it under OAuth & Permissions in their Slack app's settings and reinstall it.",
        );
      case 'ratelimited':
        throw new IntegrationApiError(
          429,
          'Slack is limiting requests right now: try again in a minute.',
        );
      default:
        throw new IntegrationApiError(502, error.message);
    }
  }

  /** "#eng", "eng", "@ada", an email, or an id → the channel to use. */
  private async place(
    token: string,
    ref: string,
    signal?: AbortSignal,
  ): Promise<Place> {
    const wanted = ref.trim();
    if (CHANNEL_ID.test(wanted))
      return { id: wanted, name: wanted, joinable: wanted.startsWith('C') };
    if (wanted.startsWith('@') || wanted.includes('@') || USER_ID.test(wanted))
      return this.directMessage(token, wanted, signal);
    const name = wanted.replace(/^#/, '').toLowerCase();
    const found = (
      await this.allChannels(token, signal).catch((e: unknown) => this.fail(e))
    ).find((c) => c.name.toLowerCase() === name);
    if (!found)
      throw new ToolInputError(
        `There's no channel #${name} the app can see (slack_list_channels lists them). For a private channel, someone in it adds the app first.`,
      );
    return {
      id: found.id,
      name: `#${found.name}`,
      joinable: !found.is_private,
    };
  }

  /** A direct message with a person, by name, email or id. */
  private async directMessage(
    token: string,
    ref: string,
    signal?: AbortSignal,
  ): Promise<Place> {
    const who = ref.replace(/^@/, '').trim().toLowerCase();
    const members = await this.members(token, signal);
    const matches = USER_ID.test(ref.trim())
      ? members.filter((m) => m.id === ref.trim())
      : members.filter((m) =>
          [m.name, m.display, m.real, m.email].some(
            (n) => n?.toLowerCase() === who,
          ),
        );
    if (matches.length !== 1)
      throw new ToolInputError(
        matches.length
          ? `"${ref}" could be ${matches.map((m) => m.real || m.name).join(' or ')}: be more precise.`
          : `No one in this Slack is called "${ref}".`,
      );
    const { channel } = await this.api<{ channel: { id: string } }>(
      token,
      'conversations.open',
      { users: matches[0].id },
      signal,
    ).catch((e: unknown) => this.fail(e));
    return {
      id: channel.id,
      name: `@${matches[0].display || matches[0].real || matches[0].name}`,
      joinable: false,
    };
  }

  private async allChannels(token: string, signal?: AbortSignal) {
    const out: Channel[] = [];
    let cursor = '';
    for (let page = 0; page < 5; page++) {
      const body = await this.api<{
        channels: Channel[];
        response_metadata?: { next_cursor?: string };
      }>(
        token,
        'conversations.list',
        {
          types: 'public_channel,private_channel',
          exclude_archived: 'true',
          limit: '1000',
          ...(cursor && { cursor }),
        },
        signal,
      );
      out.push(...body.channels);
      cursor = body.response_metadata?.next_cursor ?? '';
      if (!cursor) break;
    }
    return out;
  }

  private async members(token: string, signal?: AbortSignal) {
    const out: {
      id: string;
      name: string;
      display?: string;
      real?: string;
      email?: string;
    }[] = [];
    let cursor = '';
    for (let page = 0; page < 5; page++) {
      const body = await this.api<{
        members: {
          id: string;
          name: string;
          deleted?: boolean;
          is_bot?: boolean;
          profile?: {
            display_name?: string;
            real_name?: string;
            email?: string;
          };
        }[];
        response_metadata?: { next_cursor?: string };
      }>(
        token,
        'users.list',
        { limit: '1000', ...(cursor && { cursor }) },
        signal,
      ).catch((e: unknown) => this.fail(e));
      for (const m of body.members)
        if (!m.deleted)
          out.push({
            id: m.id,
            name: m.name,
            display: m.profile?.display_name || undefined,
            real: m.profile?.real_name || undefined,
            email: m.profile?.email || undefined,
          });
      cursor = body.response_metadata?.next_cursor ?? '';
      if (!cursor) break;
    }
    return out;
  }

  /** Member ids → names, kept a few minutes per user. */
  private async names(userId: string, token: string, signal?: AbortSignal) {
    const cached = this.people.get(userId);
    if (cached && Date.now() - cached.at < PEOPLE_TTL_MS) return cached.names;
    const members = await this.members(token, signal);
    const names = new Map(
      members.map((m) => [m.id, m.display || m.real || m.name]),
    );
    this.people.set(userId, { at: Date.now(), names });
    return names;
  }

  private messageOf(
    m: SlackMessage,
    names: ReadonlyMap<string, string>,
    withThread: boolean,
  ) {
    const text = readableText(m.text ?? '', names);
    return {
      ts: m.ts,
      at: new Date(Number(m.ts) * 1000).toISOString(),
      by: m.user ? (names.get(m.user) ?? 'someone') : (m.username ?? 'a bot'),
      text:
        text.length > MESSAGE_CHARS
          ? `${text.slice(0, MESSAGE_CHARS)}… (cut)`
          : text,
      ...(m.files?.length && {
        files: m.files.map((f) => f.name ?? 'a file'),
      }),
      ...(withThread &&
        m.reply_count && {
          thread: {
            replies: m.reply_count,
            read: 'slack_read_thread with this ts',
          },
        }),
    };
  }
}

/** A message's ts from a ts or a Slack link (…/p1712345678123456). */
export function tsOf(ref: string): string {
  const r = ref.trim();
  if (/^\d{9,11}\.\d{1,6}$/.test(r)) return r;
  const p = /\/p(\d{10})(\d{6})(?:\?|$)/.exec(r);
  if (p) return `${p[1]}.${p[2]}`;
  throw new ToolInputError(
    `"${ref}" isn't a message: give its "ts" (like 1712345678.123456) or its link.`,
  );
}
