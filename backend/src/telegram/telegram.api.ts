import { Injectable } from '@nestjs/common';

/** Something Telegram's Bot API answered with an error, e.g. a key that's wrong (401). */
export class TelegramError extends Error {
  constructor(
    message: string,
    readonly code: number,
  ) {
    super(message);
  }
}

/** What Telegram sends a bot: only messages are asked for. */
export interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number; type: string };
    from?: {
      id: number;
      first_name?: string;
      last_name?: string;
      username?: string;
    };
    text?: string;
  };
}

export interface TelegramBotInfo {
  id: number;
  username: string;
  first_name: string;
}

const BASE = 'https://api.telegram.org';

/**
 * Telegram's Bot API (https://core.telegram.org/bots/api), with a bot's key.
 * The key goes in the path, so it's never logged here. Tests replace this.
 */
@Injectable()
export class TelegramApi {
  private async call<T>(
    token: string,
    method: string,
    body: Record<string, unknown> = {},
    timeoutMs = 15_000,
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/bot${token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch {
      throw new TelegramError("Couldn't reach Telegram.", 0);
    }
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      result?: T;
      description?: string;
      error_code?: number;
    } | null;
    if (!data?.ok)
      throw new TelegramError(
        data?.description ?? `Telegram answered ${res.status}.`,
        data?.error_code ?? res.status,
      );
    return data.result as T;
  }

  /** Who the bot is; a TelegramError 401 when the key is wrong. */
  getMe(token: string) {
    return this.call<TelegramBotInfo>(token, 'getMe');
  }

  /** Telegram calls `url` with each message, with `secret` in a header. */
  setWebhook(token: string, url: string, secret: string) {
    return this.call<boolean>(token, 'setWebhook', {
      url,
      secret_token: secret,
      allowed_updates: ['message'],
    });
  }

  /** Back to asking for updates (getUpdates), or done with the bot. */
  deleteWebhook(token: string) {
    return this.call<boolean>(token, 'deleteWebhook');
  }

  /** Waits up to `waitSeconds` for messages after `offset`. */
  getUpdates(token: string, offset: number, waitSeconds: number) {
    return this.call<TelegramUpdate[]>(
      token,
      'getUpdates',
      { offset, timeout: waitSeconds, allowed_updates: ['message'] },
      (waitSeconds + 10) * 1000,
    );
  }

  sendMessage(token: string, chatId: string, text: string) {
    return this.call<unknown>(token, 'sendMessage', {
      chat_id: chatId,
      text,
      link_preview_options: { is_disabled: true },
    });
  }

  /** "typing…" in the chat, for a few seconds or until the next message. */
  typing(token: string, chatId: string) {
    return this.call<boolean>(token, 'sendChatAction', {
      chat_id: chatId,
      action: 'typing',
    });
  }
}
