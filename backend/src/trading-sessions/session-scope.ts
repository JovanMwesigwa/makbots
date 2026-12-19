/**
 * What agents may use while a trading session runs in their group chat:
 * the session's own tools, by role, and reading markets. Nothing that waits
 * for the user's approval (it would hold the chat, and the session, until
 * they answer), and none of the account-wide trading tools (they'd trade
 * outside the session's budget).
 */

import type { TradingSession } from '../generated/prisma/client.js';
import {
  ROLE_BRIEFS,
  ROLE_NAMES,
  rulesInWords,
  type SessionRole,
  type SessionRules,
} from './session-book.js';

/** Every member, whatever their role. */
export const SESSION_READ = [
  'session_status',
  'session_scan',
  'session_candles',
] as const;

/** What each role may do besides reading. */
export const ROLE_TOOLS: Record<SessionRole, readonly string[]> = {
  scout: ['session_scout', 'session_add_market', 'session_drop_market'],
  analyst: ['session_watch'],
  risk: ['session_review_trade', 'session_close_position', 'session_protect'],
  trader: [
    'session_propose_trade',
    'session_open_position',
    'session_close_position',
    'session_protect',
  ],
};

/**
 * With a risk manager in the crew, traders propose and risk reviews;
 * without one, traders open trades themselves.
 */
export function roleTools(
  role: SessionRole,
  reviewed: boolean,
): readonly string[] {
  return ROLE_TOOLS[role].filter((t) =>
    reviewed ? t !== 'session_open_position' : t !== 'session_propose_trade',
  );
}

/** Reading Hyperliquid's markets, when the agent has been given it. */
const MARKET_READS = [
  'hyperliquid_markets',
  'hyperliquid_candles',
  'hyperliquid_order_book',
];

/** The tools an agent is offered in a running session's chat. */
export function sessionTools(
  granted: readonly string[],
  role: SessionRole | undefined,
  reviewed: boolean,
): string[] {
  return [
    ...SESSION_READ,
    ...(role ? roleTools(role, reviewed) : []),
    ...MARKET_READS.filter((t) => granted.includes(t)),
  ];
}

/** How each role works with the others: who it hands to, and with which tool. */
const HANDOFFS: Record<SessionRole, (reviewed: boolean) => string> = {
  scout: () =>
    "You keep watch over all of Hyperliquid: you're woken when a market starts moving or opens up, and can scan any time with session_scout (movingNow first: what moved in the last 15 minutes and hour). Keep hunting: every time you're asked, bring something the team doesn't have yet, or say plainly that nothing's moving. Look closer with session_candles; when one is worth a look, add it (session_add_market) and tag the analyst and the risk manager with what it is and why: they decide whether it's worth entering. Let the rest go. Drop markets they passed on or that went quiet (session_drop_market). Keep the list short and liquid. You can't trade.",
  analyst: () =>
    "Read the session's markets with session_scan and session_candles (a scout, if the crew has one, picks and changes them). When the scout brings a market, look at it and say plainly, with the risk manager: worth entering, or pass. You're woken when one of the session's markets moves fast: a setup with the move or against it, or a watch moved closer. When a setup is ready, post it and tag the trader. When it needs a level that isn't there yet, set a watch (session_watch): the traders are woken with your idea when the price gets there. You can't trade.",
  risk: () =>
    "When the scout brings a market, say with the analyst whether it's worth entering: does it fit the budget, what's open, how wild it moves? Passing is fine. When a trade is proposed, review it with session_review_trade: approve (smaller, lower leverage or a tighter stop if you want), or reject it with a reason. Then tag the trader with the outcome. You can also tighten stops (session_protect) or close (session_close_position) a position going wrong. You can't open positions.",
  trader: (reviewed) =>
    reviewed
      ? "To open a trade, propose it with session_propose_trade and tag the risk manager: it opens only once they approve. You manage what's open: session_protect, session_close_position."
      : 'Open trades with session_open_position, and manage them: session_protect, session_close_position.',
};

/** What an agent is told while a session runs in its chat. */
export function sessionNote(
  session: Pick<
    TradingSession,
    'mode' | 'budgetUsd' | 'rules' | 'endsAt' | 'roles' | 'briefs'
  >,
  agentId: string,
  members: { id: string; name: string }[],
): string {
  const roles = session.roles as Record<string, SessionRole>;
  const briefs = (session.briefs ?? {}) as Record<string, string>;
  const reviewed = Object.values(roles).includes('risk');
  const role = roles[agentId];
  const briefOf = (id: string) => briefs[id]?.trim() || ROLE_BRIEFS[roles[id]];
  const crew = members
    .filter((m) => roles[m.id])
    .map(
      (m) =>
        `- @${m.name}, ${ROLE_NAMES[roles[m.id]].toLowerCase()}${m.id === agentId ? ' (you)' : ''}: ${briefOf(m.id)}`,
    )
    .join('\n');
  const mode =
    session.mode === 'paper'
      ? 'on paper: real prices, no money moves'
      : "live, with the user's real money on Hyperliquid";
  const you = role
    ? `You're the ${ROLE_NAMES[role].toLowerCase()}. Your job, as the user put it: ${briefOf(agentId)}\nHow you work with the others: ${HANDOFFS[role](reviewed)}`
    : 'You have no role in it: you can read where it stands (session_status), but leave the trading to the team.';
  return `\n\n## A trading session is running in this chat\nThe team trades Hyperliquid perps on its own, ${mode}, from a budget of $${session.budgetUsd} until ${session.endsAt.toISOString()}. Don't ask the user anything or wait for them: every trade happens straight away, and they may not be watching. But if the user writes in the chat, their message comes first: do what they ask within the limits (the tools refuse anything outside them), say what you did or changed, and keep to it for the rest of the session. If it's someone else's job, tag that teammate.\n\n${you}\n\nThe crew, and what each is there for:\n${crew}\n\nWork like a team handing work on: when you finish your part, or need someone to check it, tag the teammate whose job is next (@name) and say what you need from them. Answer what you're tagged for, briefly. Don't tag anyone when nothing needs doing. Don't post just to say you're standing by: with nothing new, one short line. A plan that isn't working (a watch that doesn't fire) is a reason to look for another, not to wait longer. The session also wakes whoever must act when something happens (a watch reached, a stop hit, a proposal waiting).\nLimits, held by code: ${rulesInWords(session.rules as unknown as SessionRules, Number(session.budgetUsd))}\nUse only the session's tools to trade.`;
}

/** How long after a session ends its agents still hear about it (the round's last replies). */
export const JUST_ENDED_MS = 10 * 60_000;

/**
 * A session in this chat ended moments ago: the replies still coming from
 * its last round stay on it, without its tools.
 */
export function endedNote(
  session: Pick<TradingSession, 'mode' | 'endReason'>,
): string {
  const why =
    session.endReason === 'stopped'
      ? 'the user stopped it'
      : session.endReason === 'drawdown'
        ? 'it hit its loss limit'
        : 'its time was up';
  return `\n\n## The trading session in this chat has just ended\nThe ${session.mode} trading session ended (${why}) and its positions were closed: the result is posted in the chat. Don't trade any more. If you answer, keep to the session: a line on how it went or what you'd do differently, nothing about other work.`;
}
