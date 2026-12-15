import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import {
  ApprovalsService,
  type ApprovalEdit,
  type ApprovalRow,
} from '../../tools/approvals.service.js';
import { GrantsService } from '../grants/grants.service.js';
import {
  editedOpen,
  Hyperliquid,
  VENUE,
  type FundsApproval,
  type OpenPositionApproval,
} from './hyperliquid.service.js';
import {
  checkRules,
  rulesInWords,
  type PerpsRulesData,
} from './perps-rules.js';
import { PerpsRulesService } from './perps-rules.service.js';
import { PerpsWatcher } from './perps-watch.js';

/**
 * What Hyperliquid's approved actions do: open the position (checked again
 * against the rules and the price), save the rules, move USDC in or out.
 * The agent must still have access. Each runs at most once.
 */
@Injectable()
export class HyperliquidActions implements OnModuleInit {
  private readonly logger = new Logger(HyperliquidActions.name);

  constructor(
    private readonly approvals: ApprovalsService,
    private readonly grants: GrantsService,
    private readonly hyperliquid: Hyperliquid,
    private readonly rules: PerpsRulesService,
    private readonly watcher: PerpsWatcher,
  ) {}

  onModuleInit() {
    this.register(
      'hyperliquid_open_position',
      'open positions',
      async (row) => {
        const approved = row.input as unknown as OpenPositionApproval;
        const opened = await this.hyperliquid.open(
          row.requestedForId,
          row.agentId,
          approved,
        );
        // Opened: watching it mustn't turn that into a failure.
        const watched = await this.watcher
          .track({
            organisationId: row.organisationId,
            userId: row.requestedForId,
            agentId: row.agentId,
            conversationId: row.conversationId,
            market: approved.market,
            side: approved.order.side,
            waiting: opened.status === 'waiting',
          })
          .then(
            () => true,
            (error: unknown) => {
              this.logger.error(
                `Opened ${approved.market} but couldn't watch it: ${String(error)}`,
              );
              return false;
            },
          );
        return {
          ...opened,
          ...(watched && {
            watching:
              "You'll post in this chat when it closes or nears liquidation.",
          }),
        };
      },
      // The user may change the order on the card before approving it.
      (row, { input }) =>
        editedOpen(row.input as unknown as OpenPositionApproval, input),
    );

    this.register(
      'hyperliquid_set_rules',
      'set trading rules',
      async (row) => {
        const { rules } = row.input as unknown as { rules: PerpsRulesData };
        // Checked again: markets may have changed since it was asked.
        const checked = await this.hyperliquid.checkedRules(rules);
        // A pause the user set stays: only they lift it.
        const before = await this.rules.get(
          row.requestedForId,
          row.agentId,
          VENUE,
        );
        await this.rules.set(row.requestedForId, row.agentId, VENUE, {
          ...checked,
          paused: before?.paused ?? false,
        });
        return {
          saved: 'The rules are set: new positions are checked against them.',
        };
      },
      // The card is a form: the user completes or changes the rules, then saves.
      (row, { input }) => {
        const { rules, problems } = checkRules({
          ...(input?.rules as object | undefined),
          paused: false,
        });
        if (!rules) throw new Error(problems.join(' '));
        const { missing: _, ...stored } = row.input as Record<string, unknown>;
        return {
          input: { ...stored, rules },
          detail: rulesInWords(rules).join('\n'),
        };
      },
    );

    this.register('hyperliquid_deposit', 'deposit to Hyperliquid', (row) =>
      this.hyperliquid.deposit(
        row.requestedForId,
        row.agentId,
        row.input as unknown as FundsApproval,
      ),
    );

    this.register('hyperliquid_withdraw', 'withdraw from Hyperliquid', (row) =>
      this.hyperliquid.withdraw(
        row.requestedForId,
        row.input as unknown as FundsApproval,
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
            `The agent no longer has access to ${what} on Hyperliquid, so nothing was done. Calling it again asks the user for access.`,
          );
        return run(row);
      },
      { atMostOnce: true, edit },
    );
  }
}
