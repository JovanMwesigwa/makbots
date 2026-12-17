import { ToolInputError } from '../integrations/integration-tools.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  tradingTemplateNamed,
  venuesOf,
  type TradingVenue,
  type VenueKind,
} from './trading-playbooks.js';

/** How a trading playbook acts: tells the user, trades on paper, or with real money. */
export type TradingMode = 'inform' | 'practice' | 'live';

/**
 * What a trading playbook's chat may do. Its runs ask the agent in that chat,
 * and whatever the agent does there is held to the playbook's mode and size
 * in code, not only by its words: an "inform" one never trades, a practice
 * one only on paper, a live one within the user's trading rules (checked by
 * the tools as always) and never above the playbook's size.
 */
export interface TradingScope {
  playbookId: string;
  name: string;
  venue: TradingVenue;
  /** The venues its chat may use. */
  venues: VenueKind[];
  mode: TradingMode;
  /** The most one trade may be, in USD (a perps position's value; a bet's cost). */
  maxUsd: number;
}

export const modeWord = (mode: string): TradingMode =>
  mode === 'LIVE' ? 'live' : mode === 'INFORM' ? 'inform' : 'practice';

/** The trading playbook whose chat this is, or null (any other chat). */
export async function tradingScope(
  prisma: PrismaService,
  conversationId: string,
): Promise<TradingScope | null> {
  const row = await prisma.playbook.findUnique({
    where: { conversationId },
    select: {
      id: true,
      template: true,
      title: true,
      mode: true,
      settings: true,
    },
  });
  const template = row && tradingTemplateNamed(row.template);
  if (!row || !template) return null;
  const settings = row.settings as Record<string, unknown>;
  return {
    playbookId: row.id,
    name: row.title ?? template.nameOf?.(settings) ?? template.name,
    venue: template.trading.venue,
    venues: venuesOf(template, settings),
    mode: modeWord(row.mode),
    maxUsd: Number(settings.sizeUsd) || 0,
  };
}

/** Tools that read: offered in every mode, on every venue (reading trades nothing). */
const READ: Record<VenueKind, string[]> = {
  perps: [
    'hyperliquid_markets',
    'hyperliquid_candles',
    'hyperliquid_find_ideas',
    'hyperliquid_opportunities',
    'hyperliquid_order_book',
    'hyperliquid_account',
    'hyperliquid_strategies',
  ],
  predictions: [
    'prediction_search',
    'prediction_opportunities',
    'prediction_compare',
    'prediction_best_price',
    'prediction_market',
    'prediction_positions',
    'prediction_account',
  ],
};

/** Tools that trade on paper. */
const PAPER: Record<VenueKind, string[]> = {
  perps: ['hyperliquid_create_strategy', 'hyperliquid_cancel_strategy'],
  predictions: ['prediction_paper_buy', 'prediction_paper_sell'],
};

/** Tools that trade with real money (never funds or rules: those stay the user's). */
const LIVE: Record<VenueKind, string[]> = {
  perps: [
    'hyperliquid_open_position',
    'hyperliquid_create_strategy',
    'hyperliquid_cancel_strategy',
    'hyperliquid_set_tpsl',
    'hyperliquid_close_position',
    'hyperliquid_cancel_order',
  ],
  predictions: ['prediction_bet', 'prediction_sell'],
};

/** Always kept: asking the user for access, or to connect an app. */
const ASKING = ['request_access', 'request_connect', 'request_setup'];

/**
 * The tools a trading playbook's chat may use, of those it has: every
 * market to read (the user asks about any there, e.g. /opportunities
 * perps in a prediction digest's chat), and trades only on its own venues,
 * as its mode allows.
 */
export function scopedTools(scope: TradingScope, names: string[]): string[] {
  const allowed = new Set([
    ...ASKING,
    ...Object.values(READ).flat(),
    ...scope.venues.flatMap((v) => [
      ...(scope.mode === 'practice' ? PAPER[v] : []),
      ...(scope.mode === 'live' ? LIVE[v] : []),
    ]),
  ]);
  return names.filter((name) => allowed.has(name));
}

const MODE_WORDS: Record<TradingMode, string> = {
  inform: 'tells you what it sees and never trades',
  practice: 'trades on paper only',
  live: 'trades with real money, within your trading rules',
};

/**
 * Checks one trade against the playbook in code: an "inform" playbook
 * makes none, a practice one only on paper, and none above its size.
 */
export function checkTrade(
  scope: TradingScope | null,
  trade: { paper: boolean; usd: number },
): void {
  if (!scope) return;
  if (scope.mode === 'inform')
    throw new ToolInputError(
      `This chat is the playbook "${scope.name}", which ${MODE_WORDS.inform}: tell the user what you'd do instead. They can switch it to paper or live in Playbooks.`,
    );
  if (scope.mode === 'practice' && !trade.paper)
    throw new ToolInputError(
      `This chat is the playbook "${scope.name}", which ${MODE_WORDS.practice}: make it a paper trade.`,
    );
  if (scope.maxUsd > 0 && trade.usd > scope.maxUsd + 0.005)
    throw new ToolInputError(
      `The playbook "${scope.name}" trades at most $${scope.maxUsd} at a time: make it $${scope.maxUsd} or less.`,
    );
}

/** What the agent is told in a trading playbook's chat. */
export function scopeNote(scope: TradingScope): string {
  const venue = scope.venues
    .map((v) => (v === 'perps' ? 'Hyperliquid perps' : 'prediction markets'))
    .join(' and ');
  const size = scope.maxUsd > 0 ? ` At most $${scope.maxUsd} a trade.` : '';
  const how =
    scope.mode === 'inform'
      ? "It only informs: read the markets and tell the user what you see and what you'd do, never trade."
      : scope.mode === 'practice'
        ? scope.venues.includes('perps')
          ? 'It trades on paper: hyperliquid_create_strategy with paper true (a trigger level just past the price fills it almost at once), never a live order.'
          : 'It trades on paper: prediction_paper_buy and prediction_paper_sell, never a live bet.'
        : 'It trades with the user\'s real money, within their trading rules (the tools check them, and ask the user when their autonomy is "ask").';
  return `\n\n## This chat is a trading playbook\nThis chat belongs to the user's playbook "${scope.name}" on ${venue}. ${how}${size} You can still read any market here (Hyperliquid perps and prediction markets) when the user asks: only trading is held to this playbook. Answer what the user asks now, even if it isn't what the playbook is about.`;
}
