import { Injectable } from '@nestjs/common';

/** How an app says whether the user's account on it is set up (request_setup). */
export interface SetupCheck {
  /** Is it set up for this user now? */
  ready(userId: string): Promise<boolean>;
  /** What setting it up is, finishing "Set up …": "your Polymarket account for live bets". */
  what: string;
}

/**
 * The apps whose account needs setting up beyond connecting (Polymarket's
 * Builder key, a Limitless account): each registers how to tell it's
 * done, as its module starts. A setup request is approved only once it is.
 */
@Injectable()
export class SetupChecks {
  private readonly checks = new Map<string, SetupCheck>();

  register(integration: string, check: SetupCheck) {
    this.checks.set(integration, check);
  }

  get(integration: string): SetupCheck | undefined {
    return this.checks.get(integration);
  }
}
