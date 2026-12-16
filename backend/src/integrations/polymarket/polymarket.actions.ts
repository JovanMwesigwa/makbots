import { Injectable, type OnModuleInit } from '@nestjs/common';
import {
  ApprovalsService,
  type ApprovalEdit,
  type ApprovalRow,
} from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import {
  PolymarketLive,
  type BetApproval,
  type DepositApproval,
} from './polymarket-live.js';
import { checkRules, rulesInWords } from './prediction-rules.js';

/**
 * What Polymarket's approved actions do: place the bet (checked again
 * against the rules, the account and the book), save the agent's betting
 * rules, add funds. The agent must still have access. Each runs at most
 * once.
 */
@Injectable()
export class PolymarketActions implements OnModuleInit {
  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly live: PolymarketLive,
  ) {}

  onModuleInit() {
    this.register('polymarket_bet', 'bet on Polymarket', async (row) => ({
      // Shaped like the autopilot answer, so the chat shows the same card.
      venue: 'polymarket',
      venueName: 'Polymarket',
      paper: false,
      ...(await this.live.bet(
        {
          organisationId: row.organisationId,
          userId: row.requestedForId,
          agentId: row.agentId,
          conversationId: row.conversationId,
        },
        row.input as unknown as BetApproval,
      )),
    }));

    this.register(
      'polymarket_set_rules',
      'set betting rules on Polymarket',
      async (row) => {
        const { predictionRules } = row.input as {
          predictionRules: Record<string, unknown>;
        };
        // A pause the user set stays: only they lift it.
        const before = await this.live.rules(row.requestedForId, row.agentId);
        const rules = await this.live.setRules(
          row.requestedForId,
          row.agentId,
          { ...predictionRules, paused: before?.paused ?? false },
        );
        return {
          saved:
            'The betting rules are set: live bets are checked against them.',
          rules: rulesInWords(rules),
        };
      },
      // The card is a form: the user changes the numbers, then saves.
      (_row, { input }) => {
        const { rules, problems } = checkRules({
          ...(input?.predictionRules as object | undefined),
          paused: false,
        });
        if (!rules) throw new Error(problems.join(' '));
        return {
          input: { predictionRules: rules },
          detail: rulesInWords(rules).join('\n'),
        };
      },
    );

    this.register('polymarket_deposit', 'add funds to Polymarket', (row) =>
      this.live.deposit(
        row.requestedForId,
        row.agentId,
        row.input as unknown as DepositApproval,
      ),
    );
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
    this.approvals.registerExternal(
      tool,
      async (row) => {
        if (!(await this.grants.allows(row.requestedForId, row.agentId, tool)))
          throw new Error(
            `The agent no longer has access to ${what}, so nothing was done. Calling it again asks the user for access.`,
          );
        return run(row);
      },
      { atMostOnce: true, edit },
    );
  }
}
