import { Injectable } from '@nestjs/common';
import { AgentFunction, type AgentFunctionContext } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { isAddress, type Address } from 'viem';
import { ApprovalsService } from '../../tools/approvals.service.js';
import { currentReply } from '../../tools/reply-context.js';
import { objectSchema } from '../../tools/tool-schema.js';
import { IntegrationTools, ToolInputError } from '../integration-tools.js';
import { CHAIN_KEYS } from './altana-network.js';
import { AltanaWallets } from './altana.service.js';

type BalanceInput = { tokens?: string[] };

type DepositInput = { chain?: string; token?: string };

type SendInput = {
  chain: string;
  token: string;
  amount: string;
  to: string;
};

/**
 * The agent functions for the user's Altana wallet: what's in it on each
 * chain, and paying from it with the wallet's key, once the
 * user approves the payment's card (AltanaActions), within its spending
 * limit. Run through IntegrationTools
 * (no access: it's asked for).
 */
@Injectable()
@Can.Anyone()
export class AltanaTools {
  constructor(
    private readonly wallets: AltanaWallets,
    private readonly approvals: ApprovalsService,
    private readonly runner: IntegrationTools,
  ) {}

  @AgentFunction({
    name: 'altana_get_balance',
    description:
      "The user's Altana wallet, the agentic wallet all their agents share: its address (the same on every chain; anyone can send money to it), and for each chain the user turned on, what it holds (the chain's coin and each token added to the app) and which tokens you may send there. Pass `tokens` to also read tokens not added to the app, by contract address (e.g. a test token from a faucet): they're listed under notAddedToTheApp on each chain where they exist. Also your spending limit, the most you may send in one payment. Other agents of the user's use the same wallet, each with its own limit.",
    inputSchema: objectSchema<BalanceInput>(
      {
        tokens: {
          type: 'array',
          description:
            'Token contract addresses to read too (0x and 40 hex characters), for tokens not added to the app',
          items: { type: 'string', maxLength: 42 },
          maxItems: 10,
        },
      },
      [],
    ),
  })
  getBalance(input: BalanceInput, ctx: AgentFunctionContext) {
    return this.runner.run('altana_get_balance', ctx, () => {
      const { userId, agentId } = currentReply();
      const tokens = [...new Set((input?.tokens ?? []).map((t) => t.trim()))];
      const wrong = tokens.find((t) => !isAddress(t, { strict: false }));
      if (wrong)
        throw new ToolInputError(
          `"${wrong}" isn't a contract address: 0x and 40 hex characters.`,
        );
      return this.wallets.balance(
        userId,
        agentId,
        tokens.slice(0, 10) as Address[],
      );
    });
  }

  @AgentFunction({
    name: 'altana_show_limits',
    description:
      "Shows the user a card right here in the chat with your spending limit on their Altana wallet, the most you may send in one payment, and whether you may spend from it at all. They can allow spending and set or change the limit in the card. Use it whenever they want to see or change your limits, or a limit stops you; don't send them to another page.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  showLimits(_input: Record<string, never>, ctx: AgentFunctionContext) {
    return this.runner.run('altana_show_limits', ctx, () => {
      const { userId, agentId } = currentReply();
      return this.wallets.limits(userId, agentId);
    });
  }

  @AgentFunction({
    name: 'altana_show_deposit',
    description:
      "Shows the user a card right here in the chat to deposit into their Altana wallet: its address as a QR code, to scan or copy, and the network to send on. Use it whenever they want to add funds, top up, deposit or receive money, or ask for the wallet's address to pay into. Name the network when you know it (and the token, if it's one): the address is the same on every network, but money sent on a network the wallet isn't on can be lost.",
    inputSchema: objectSchema<DepositInput>(
      {
        chain: {
          type: 'string',
          enum: [...CHAIN_KEYS],
          description: 'The network to deposit on',
        },
        token: {
          type: 'string',
          description:
            'The token to deposit, on that network: its symbol (e.g. "USDC") or contract address',
          maxLength: 42,
        },
      },
      [],
    ),
  })
  showDeposit(input: DepositInput, ctx: AgentFunctionContext) {
    return this.runner.run('altana_show_deposit', ctx, () => {
      const { userId } = currentReply();
      return this.wallets.deposit(userId, input ?? {});
    });
  }

  @AgentFunction({
    name: 'altana_send',
    description:
      'Asks the user to approve sending a token or the network\'s own coin (CELO, ETH, BNB) from their Altana wallet to an address: they see a card with the payment (the amount, who gets it, on which network, the fee). Only what the user asked for, to an address they gave you. Check altana_get_balance first for which chains and tokens you may send (a token not added to the app can be sent by its contract address: approving adds it); each payment must be within your spending limit. It answers "pending": it\'s sent once they approve, from the wallet, and you will be told the outcome with a link to the transaction.',
    inputSchema: objectSchema<SendInput>(
      {
        chain: {
          type: 'string',
          enum: [...CHAIN_KEYS],
          description: 'Which chain to send on',
        },
        token: {
          type: 'string',
          description:
            'The token: its symbol as altana_get_balance shows it (e.g. "USDC", "USDT", or the network\'s coin: "CELO", "ETH", "BNB"), or its contract address (one not added to the app is added when the user approves)',
          maxLength: 42,
        },
        amount: {
          type: 'string',
          description:
            'How much of the token, as a plain number, e.g. "5" or "0.25"',
          maxLength: 40,
        },
        to: {
          type: 'string',
          description: 'The address to send it to: 0x and 40 hex characters',
          maxLength: 42,
        },
      },
      ['chain', 'token', 'amount', 'to'],
    ),
  })
  send(input: SendInput, ctx: AgentFunctionContext) {
    return this.runner.run('altana_send', ctx, async () => {
      const to = input.to.trim();
      if (!isAddress(to, { strict: false }))
        throw new ToolInputError(
          `"${input.to}" isn't an address: it's 0x and 40 hex characters.`,
        );
      const reply = currentReply();
      const review = await this.wallets.reviewSend(
        reply.userId,
        reply.agentId,
        {
          chain: input.chain,
          token: input.token,
          amount: input.amount.trim(),
          to: to as Address,
        },
      );
      return this.approvals.request(reply, {
        toolCallId: ctx.toolCallId,
        toolName: 'altana_send',
        input: review.input as object,
        title: review.title,
        detail: review.detail,
      });
    });
  }
}
