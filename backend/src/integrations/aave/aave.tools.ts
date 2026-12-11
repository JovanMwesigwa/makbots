import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools } from '../integration-tools.js';
import {
  networksOf,
  WALLET_INPUT,
  type WalletKind,
} from '../wallets/dapp-wallets.js';
import { AAVE_DAPP } from './aave-network.js';
import { AaveService, type Lending, type LendingKind } from './aave.service.js';

/** The networks Aave runs on, with any of the user's wallets, as the agent names them. */
const AAVE_CHAINS = networksOf(AAVE_DAPP);

const CHAIN = {
  type: 'string',
  enum: AAVE_CHAINS,
  description: 'The network Aave runs on',
} as const;

const TOKEN = {
  type: 'string',
  description:
    'The token: its symbol (e.g. "USDC") or contract address (one not added to the app is added when the user approves)',
  maxLength: 42,
} as const;

const schema = (amount: string) =>
  objectSchema<Lending>(
    {
      chain: CHAIN,
      token: TOKEN,
      amount: { type: 'string', description: amount, maxLength: 40 },
      wallet: WALLET_INPUT,
    },
    ['chain', 'token', 'amount'],
  );

/**
 * The agent functions for Aave: the position and markets, and supplying,
 * withdrawing, borrowing and repaying, which ask the user first (ApprovalsService):
 * a checkout card, and once approved it's made from the user's wallet on
 * that network, Altana or Privy (AaveActions). Access is checked by the tool
 * permission layer (none: it's asked for).
 */
@Injectable()
@Can.Anyone()
export class AaveTools {
  constructor(
    private readonly aave: AaveService,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'aave_list_markets',
    description:
      "The user's wallet on Aave on a network (Altana or Privy, whichever is there): its position (supplied, borrowed, what it can still borrow, the loan's health factor), and the markets for its tokens: what supplying earns and borrowing costs a year (they change), whether the token counts as collateral, what the wallet holds, has supplied and owes, and whether you may use it. Check it before supplying, withdrawing, borrowing or repaying.",
    inputSchema: objectSchema<{ chain: string; wallet?: WalletKind }>(
      { chain: CHAIN, wallet: WALLET_INPUT },
      ['chain'],
    ),
  })
  listMarkets(
    input: { chain: string; wallet?: WalletKind },
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run('aave_list_markets', ctx, () => {
      const { userId } = currentReply();
      return this.aave.markets(userId, input.chain, input.wallet);
    });
  }

  @AgentFunction({
    name: 'aave_supply',
    description:
      'Asks the user to approve supplying a token to Aave from their wallet, to earn interest: they see a card with the amount, the rate and what stays in the wallet. Only what the user asked for. It answers "pending": it is made once they approve, from the wallet, and you will be told the outcome. Only the tokens you may use, or another by its contract address, within your spending limit. It stays the wallet\'s, and can be withdrawn.',
    inputSchema: schema('How much, as a plain number, e.g. "5"'),
  })
  supply(input: Lending, ctx: AgentFunctionContext) {
    return this.ask('aave_supply', 'supply', input, ctx);
  }

  @AgentFunction({
    name: 'aave_withdraw',
    description:
      'Asks the user to approve withdrawing a token the wallet supplied to Aave, back to their wallet, with the interest it earned: they see a card first. Only what the user asked for. It answers "pending": it is made once they approve, from the wallet, and you will be told the outcome.',
    inputSchema: schema(
      'How much, as a plain number, e.g. "5", or "all" for everything supplied',
    ),
  })
  withdraw(input: Lending, ctx: AgentFunctionContext) {
    return this.ask('aave_withdraw', 'withdraw', input, ctx);
  }

  @AgentFunction({
    name: 'aave_borrow',
    description:
      "Asks the user to approve borrowing a token from Aave into their wallet, at Aave's variable rate, against what the wallet supplied as collateral: they see a card with the amount, the rate, what's owed after and the loan's health factor. Only when the user asked for a loan, never on your own: tell them the rate, and that the collateral can be liquidated if its value falls (health factor under 1). Refused if it would leave the health factor under 1.5, or over what the collateral allows. It answers \"pending\": it is made once they approve, from the wallet, and you will be told the outcome. Only the tokens you may use, or another by its contract address, within your spending limit.",
    inputSchema: schema('How much, as a plain number, e.g. "5"'),
  })
  borrow(input: Lending, ctx: AgentFunctionContext) {
    return this.ask('aave_borrow', 'borrow', input, ctx);
  }

  @AgentFunction({
    name: 'aave_repay',
    description:
      'Asks the user to approve repaying what their wallet owes Aave, from the wallet: they see a card first. Only what the user asked for. It answers "pending": it is made once they approve, from the wallet, and you will be told the outcome. Within your spending limit.',
    inputSchema: schema(
      'How much, as a plain number, e.g. "5", or "all" for everything owed with its interest',
    ),
  })
  repay(input: Lending, ctx: AgentFunctionContext) {
    return this.ask('aave_repay', 'repay', input, ctx);
  }

  private ask(
    tool: string,
    kind: LendingKind,
    input: Lending,
    ctx: AgentFunctionContext,
  ) {
    return this.runner.run(tool, ctx, async () => {
      const reply = currentReply();
      const review = await this.aave.review(
        reply.userId,
        reply.agentId,
        kind,
        input,
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: tool,
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
