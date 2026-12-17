import { Injectable, Logger } from '@nestjs/common';

export interface Notifier {
  /** As people read it, e.g. "Telegram". */
  name: string;
  /** Whether the user has it set up and paired, in this organisation. */
  ready(userId: string, organisationId: string): Promise<boolean>;
  /** Sends the user a message there (plain text, Markdown-ish). */
  send(userId: string, organisationId: string, text: string): Promise<void>;
}

/**
 * Telling a user something in an app of theirs (their own Telegram or Slack
 * bot), not as a reply to a message they sent: a playbook's reports. Each
 * app that can do it registers itself under its key, so what sends needn't
 * know them.
 */
@Injectable()
export class Notifiers {
  private readonly logger = new Logger(Notifiers.name);
  private readonly apps = new Map<string, Notifier>();

  register(app: string, notifier: Notifier): void {
    this.apps.set(app, notifier);
  }

  /** The apps the user can be told on, in this organisation, with their names. */
  /** Every app that can pass things on, set up or not. */
  all(): { key: string; name: string }[] {
    return [...this.apps].map(([key, n]) => ({ key, name: n.name }));
  }

  async ready(
    userId: string,
    organisationId: string,
  ): Promise<{ key: string; name: string }[]> {
    const ready: { key: string; name: string }[] = [];
    for (const [key, notifier] of this.apps) {
      const ok = await notifier
        .ready(userId, organisationId)
        .catch(() => false);
      if (ok) ready.push({ key, name: notifier.name });
    }
    return ready;
  }

  /** Sends it; false (and logged) if it couldn't. */
  async send(
    app: string,
    userId: string,
    organisationId: string,
    text: string,
  ): Promise<boolean> {
    const notifier = this.apps.get(app);
    if (!notifier) return false;
    try {
      if (!(await notifier.ready(userId, organisationId))) return false;
      await notifier.send(userId, organisationId, text);
      return true;
    } catch (error) {
      this.logger.warn(`Couldn't send on ${app}: ${String(error)}`);
      return false;
    }
  }
}
