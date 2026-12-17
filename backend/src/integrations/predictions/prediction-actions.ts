import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ApprovalsService,
  type ApprovalEdit,
  type ApprovalRow,
} from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import { PredictionLive, type BetApproval } from './prediction-live.js';
import { checkRules, rulesInWords } from './prediction-rules.js';
import { PredictionVenues } from './prediction-venues.js';

/** Approvals asked for before the tools were shared (polymarket_*): still Polymarket's. */
const LEGACY: Record<string, string> = {
  polymarket_bet: 'prediction_bet',
  polymarket_set_rules: 'prediction_set_rules',
  polymarket_deposit: 'prediction_deposit',
};

/**
 * What prediction markets' approved actions do, on the venue each was asked
 * for: place the bet (checked again against the rules, the account and the
 * book), save the agent's betting rules, add funds. The agent must still
 * have access on that venue. Each runs at most once.
 */
@Injectable()
export class PredictionActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly live: PredictionLive,
    private readonly venues: PredictionVenues,
  ) {}

  onModuleInit() {
    const bet = async (row: ApprovalRow) => {
      const input = row.input as unknown as BetApproval;
      // Shaped like the autopilot answer, so the chat shows the same card.
      return {
        paper: false,
        ...(await this.live.bet(
          {
            organisationId: row.organisationId,
            userId: row.requestedForId,
            agentId: row.agentId,
            conversationId: row.conversationId,
          },
          { ...input, venue: venueOf(row) },
        )),
      };
    };

    const setRules = async (row: ApprovalRow) => {
      const { predictionRules } = row.input as {
        predictionRules: Record<string, unknown>;
      };
      const venue = venueOf(row);
      // A pause the user set stays: only they lift it.
      const before = await this.live.rules(
        row.requestedForId,
        row.agentId,
        venue,
      );
      const rules = await this.live.setRules(
        row.requestedForId,
        row.agentId,
        venue,
        { ...predictionRules, paused: before?.paused ?? false },
      );
      return {
        saved: `The betting rules on ${this.venues.get(venue).name} are set: live bets there are checked against them.`,
        rules: rulesInWords(rules),
      };
    };
    // The card is a form: the user changes the numbers, then saves.
    const editRules = (row: ApprovalRow, { input }: ApprovalEdit) => {
      const { rules, problems } = checkRules({
        ...(input?.predictionRules as object | undefined),
        paused: false,
      });
      if (!rules) throw new Error(problems.join(' '));
      return {
        input: { venue: venueOf(row), predictionRules: rules },
        detail: rulesInWords(rules).join('\n'),
      };
    };

    const deposit = (row: ApprovalRow) => {
      const { live } = this.venues.live(venueOf(row));
      if (!live.deposits) throw new Error('This venue takes no deposits.');
      return live.deposits.send(
        row.requestedForId,
        row.agentId,
        row.input as object,
      );
    };

    for (const tool of ['prediction_bet', 'polymarket_bet'])
      this.register(tool, 'bet', bet);
    for (const tool of ['prediction_set_rules', 'polymarket_set_rules'])
      this.register(tool, 'set betting rules', setRules, editRules);
    for (const tool of ['prediction_deposit', 'polymarket_deposit'])
      this.register(tool, 'add funds', deposit);
  }

  private register(
    tool: string,
    what: string,
    run: (row: ApprovalRow) => Promise<unknown>,
    edit?: (
      row: ApprovalRow,
      edit: ApprovalEdit,
    ) => { input: unknown; detail: string },
  ) {
    const shared = LEGACY[tool] ?? tool;
    this.approvals.registerExternal(
      tool,
      async (row) => {
        const venue = venueOf(row);
        const allowed = await this.grants.integrationsAllowing(
          row.requestedForId,
          row.agentId,
          shared,
          [venue],
        );
        if (!allowed.length)
          throw new Error(
            `The agent no longer has access to ${what} on ${this.venues.has(venue) ? this.venues.get(venue).name : venue}, so nothing was done. Calling it again asks the user for access.`,
          );
        return run(row);
      },
      { atMostOnce: true, edit },
    );
  }
}

/** The venue an approval was asked for (older ones, before venues: Polymarket). */
const venueOf = (row: ApprovalRow) =>
  (row.input as { venue?: string } | null)?.venue ?? 'polymarket';
