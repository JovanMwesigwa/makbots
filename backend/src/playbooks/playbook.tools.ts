import { Injectable, NotFoundException } from '@nestjs/common';
import { AgentFunction } from '@nestjs/ai';
import { Can } from '@nestjs/authorization';
import { currentReply } from '../tools/reply-context.js';
import { objectSchema, type ToolProp } from '../tools/tool-schema.js';
import { UsersService } from '../users/users.service.js';
import { PlaybooksService } from './playbooks.service.js';

const NOT_FOUND =
  "There's no playbook with that id. Call playbook_list to see them.";

/** The fill-in settings of the ready-made playbooks, flat (each says which it's for). */
type Settings = {
  amountUsd?: number;
  token?: string;
  weekday?: number;
  time?: string;
  monthlyBudgetUsd?: number;
  dropPercent?: number;
  tokens?: string[];
  moveAlertPercent?: number;
  everyMinutes?: number;
  market?: string;
  markets?: string;
  sizeUsd?: number;
  fundingAprPercent?: number;
  movePercent?: number;
  topic?: string;
  movePoints?: number;
  times?: string[];
  categories?: string[];
};
type Mode = 'inform' | 'practice' | 'live';
type Step = { app: string; instruction: string };

const SETTINGS: Record<keyof Settings, ToolProp> = {
  amountUsd: { type: 'number', description: 'weekly_buy: dollars per buy' },
  token: {
    type: 'string',
    description: 'weekly_buy, safety_net: the token',
    enum: ['ETH', 'BTC', 'SOL'],
  },
  weekday: {
    type: 'integer',
    description: 'weekly_buy: the day, 0 (Sunday) to 6',
  },
  time: {
    type: 'string',
    description: 'weekly_buy, morning_brief: "HH:MM", 24-hour',
    maxLength: 5,
  },
  monthlyBudgetUsd: {
    type: 'number',
    description: 'weekly_buy: the most it spends in a month',
  },
  dropPercent: {
    type: 'number',
    description: "safety_net: how far below today's price it acts",
  },
  tokens: {
    type: 'array',
    description: 'morning_brief, price_check: the tokens: ETH, BTC, SOL',
    items: { type: 'string', maxLength: 3 },
    maxItems: 3,
  },
  moveAlertPercent: {
    type: 'number',
    description: 'morning_brief: flag moves at least this big',
  },
  everyMinutes: {
    type: 'integer',
    description:
      'price_check, trend_rider, value_hunter: how often, in whole minutes: any number from 5 to 10080 (a week), e.g. 10',
  },
  market: {
    type: 'string',
    description:
      'trend_rider, funding_harvest, move_watch: the Hyperliquid market, e.g. "BTC"',
    maxLength: 32,
  },
  markets: {
    type: 'string',
    description:
      'perps_brief: up to five Hyperliquid markets, e.g. "BTC, ETH, SOL". opportunity_digest: "perps", "predictions" or "both"',
    maxLength: 80,
  },
  sizeUsd: {
    type: 'number',
    description:
      "Trading playbooks: the most one trade may be, in USD (a position's value, a bet's cost), 5 to 5000",
  },
  fundingAprPercent: {
    type: 'number',
    description:
      'funding_harvest: the funding level, as a yearly rate in percent (either way), e.g. 50',
  },
  movePercent: {
    type: 'number',
    description: 'move_watch: how far the price moves, in percent, e.g. 3',
  },
  topic: {
    type: 'string',
    description:
      'odds_mover, value_hunter, closing_soon, odds_brief: the prediction markets\' topic, e.g. "Fed rates", "Premier League"; empty for the busiest markets',
    maxLength: 60,
  },
  movePoints: {
    type: 'number',
    description:
      'odds_mover: how far the odds move, in percentage points, e.g. 10',
  },
  times: {
    type: 'array',
    description:
      'opportunity_digest: when it goes out, any of "morning" (8:00), "noon" (12:00), "evening" (18:00), in the user\'s time zone',
    items: { type: 'string', maxLength: 8 },
    maxItems: 3,
  },
  categories: {
    type: 'array',
    description:
      'opportunity_digest: up to five categories, as tags: crypto, stocks, commodities (perps and prediction markets), sports, politics, tech, finance, weather (prediction markets), or any topic, e.g. "AI"; [] for every category',
    items: { type: 'string', maxLength: 30 },
    maxItems: 5,
  },
};

const MODE: ToolProp = {
  type: 'string',
  description:
    'Trading playbooks only: "inform" (reads the markets and tells the user, never trades), "practice" (trades on paper, the default) or "live" (real money, within the agent\'s trading rules, which must be set first). Others run in practice.',
  enum: ['inform', 'practice', 'live'],
};

const NAME: ToolProp = {
  type: 'string',
  description:
    'A name of the user\'s own for it, e.g. "Morning ETH check"; empty for the playbook\'s own',
  maxLength: 80,
};

const STEPS: ToolProp = {
  type: 'array',
  description:
    'What happens after each report, in order (replaces the ones it has; [] for none). Each an app of the user\'s, from playbook_catalog\'s "apps" marked ready (one not ready, e.g. Telegram not paired yet, the user sets up in Apps first: say so), and what you do with it. An app marked direct with an empty instruction just gets the report (no AI).',
  items: {
    type: 'object',
    properties: {
      app: {
        type: 'string',
        description: 'The app\'s key, e.g. "gmail", "telegram"',
        maxLength: 40,
      },
      instruction: {
        type: 'string',
        description:
          'What to do with it after each report, e.g. "Email it to my accountant"; empty to just send the report',
        maxLength: 500,
      },
    },
    required: ['app', 'instruction'],
    additionalProperties: false,
  },
  maxItems: 5,
};

const DEFINITION: ToolProp = {
  type: 'string',
  description: `One of the user's own playbooks, as JSON: {"trigger": T, "conditions": [C], "action": A, "monthlyBudgetUsd": number|null, "after": "keep"|"stop"}.
T is {"kind":"schedule","repeat":"daily"|"weekly"|"monthly","time":"HH:MM","days":[0-6] (weekly),"dayOfMonth":1-28 (monthly)}, or {"kind":"schedule","repeat":"interval","everyMinutes":5-10080}, or {"kind":"price","token":"ETH"|"BTC"|"SOL","move":"below"|"above" (a price in dollars) or "falls"|"rises" (a percentage from when it starts),"value":number} (checked every 15 minutes).
C (up to 3, all must hold) is {"token","op":"below"|"above","usd":number}.
A is {"kind":"buy","token","amountUsd"}, {"kind":"sell","token","percent"}, or {"kind":"alert","note":"what to tell the user"}.
Buys need a monthlyBudgetUsd unless after is "stop". Times are in the user's time zone.`,
  maxLength: 3000,
};

type Which = { playbookId: string };
const PLAYBOOK_ID: ToolProp = {
  type: 'string',
  description: "The playbook's id, from playbook_list",
  maxLength: 64,
};
const which = objectSchema<Which>({ playbookId: PLAYBOOK_ID }, ['playbookId']);

type StartInput = Settings & {
  template: string;
  name?: string;
  mode?: Mode;
  steps?: Step[];
};
type OfferInput = Settings & {
  template: string;
  name?: string;
  mode?: Mode;
};
type UpdateInput = Settings & {
  playbookId: string;
  name?: string;
  mode?: Mode;
  steps?: Step[];
  definition?: string;
};
type CreateInput = {
  name: string;
  summary?: string;
  definition: string;
  steps?: Step[];
};

/**
 * Playbooks from the chat: the catalog, starting one in practice mode
 * (pretend trades at real prices, so nothing can be lost), building one of
 * the user's own from what they say, changing any of them (settings, name,
 * what happens after each report), and pausing and resuming them. Stopping
 * one for good is in the app.
 */
@Injectable()
@Can.Anyone()
export class PlaybookTools {
  constructor(
    private readonly playbooks: PlaybooksService,
    private readonly users: UsersService,
  ) {}

  @AgentFunction({
    name: 'playbook_catalog',
    description:
      'The playbooks there are: ready-made strategies (a weekly buy, a safety net that sells on a big drop, a morning price brief, a price check every few minutes) that run on their own once started, and trading playbooks (category "trade", venue perps, predictions or both: an opportunity digest every morning, noon or evening in the categories the user picks, a trend rider, a funding harvester, a big-move watcher, a daily perps desk, an odds mover, a value hunter, markets closing soon, a daily odds desk): code watches for their trigger, then you read the markets and decide, in their mode (inform, practice on paper, or live). Each has a key, its modes, what it does, its fill-in sentence and its fields with their defaults and limits. The user\'s own playbooks (keys "custom:…") come last; they have no fields, and start as they are. Also the apps the user can have used after each report ("apps"). Call it when the user wants something run for them regularly around crypto prices or buying, before playbook_start or playbook_create.',
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  async catalog() {
    const { user, reply } = await this.caller();
    const [all, apps] = await Promise.all([
      this.playbooks.catalog(user, reply.organisationId),
      this.playbooks.apps(user, reply.organisationId),
    ]);
    return {
      playbooks: all.map((p) => ({
        key: p.key,
        name: p.name,
        summary: p.summary,
        sentence: p.sentence,
        ...('venue' in p && p.venue && { venue: p.venue }),
        modes: p.modes,
        fields: p.fields.map((f) => ({
          key: f.key,
          kind: f.kind,
          ...(f.kind !== 'interval' && f.options && { options: f.options }),
          ...(f.min !== undefined && { min: f.min, max: f.max }),
          default: f.default,
        })),
      })),
      apps,
    };
  }

  @AgentFunction({
    name: 'playbook_start',
    description:
      'Starts a ready-made playbook (or one of the user\'s own, "custom:…") for the user, run by you, in practice mode (real prices, pretend trades, nothing spent) unless a trading one is given another mode. It reports in its own chat with you; a trading one asks you there when its trigger fires. To suggest one rather than start it, use playbook_offer. Use the keys and fields from playbook_catalog; settings left out take their defaults; times are 24-hour "HH:MM" in the user\'s time zone; weekday is 0 (Sunday) to 6. When the user wants something no ready-made one does, use playbook_create. Confirm the settings with the user first.',
    inputSchema: objectSchema<StartInput>(
      {
        template: {
          type: 'string',
          description:
            'The playbook key, e.g. "weekly_buy", or "custom:…" for one of the user\'s own',
          maxLength: 64,
        },
        name: NAME,
        mode: MODE,
        steps: STEPS,
        ...SETTINGS,
      },
      ['template'],
    ),
  })
  async start({ template, name, mode, steps, ...settings }: StartInput) {
    const { user, reply } = await this.caller();
    try {
      const p = await this.playbooks.start(user, reply.organisationId, {
        agentId: reply.agentId,
        template,
        name,
        mode,
        steps,
        settings: { timeZone: reply.timeZone ?? 'UTC', ...settings },
      });
      return started(p);
    } catch (error) {
      return { error: problem(error) };
    }
  }

  @AgentFunction({
    name: 'playbook_offer',
    description:
      'Offers the user a playbook, filled in, as a card in the chat ("Turn this into a playbook?"): they add it with one tap, or edit it first; nothing starts until they do. Offer a trading one (category "trade" in playbook_catalog) after you place a trade or bet, open a paper one, or share ideas or odds, when what you did could repeat on its own: fill it from what just happened (the market, the size, the topic) and say why in one line. Also for /automate. Once per idea in a chat, never pushy, and not when the user turned one down. Practice (paper) unless the user asked for live or to just be told.',
    inputSchema: objectSchema<OfferInput>(
      {
        template: {
          type: 'string',
          description:
            'The playbook key from playbook_catalog, e.g. "trend_rider"',
          maxLength: 64,
        },
        name: NAME,
        mode: MODE,
        ...SETTINGS,
      },
      ['template'],
    ),
  })
  async offer({ template, name, mode, ...settings }: OfferInput) {
    const { user, reply } = await this.caller();
    try {
      const offer = await this.playbooks.offer(user, reply.organisationId, {
        agentId: reply.agentId,
        template,
        name,
        mode,
        settings: { timeZone: reply.timeZone ?? 'UTC', ...settings },
      });
      return {
        playbookOffer: offer,
        note: "The user sees it as a card with Add and Edit buttons. In one line, say what it would do and why it fits; don't repeat the card.",
      };
    } catch (error) {
      return { error: problem(error) };
    }
  }

  @AgentFunction({
    name: 'playbook_create',
    description:
      'Builds a playbook of the user\'s own from what they describe in plain words, when no ready-made one fits (e.g. "every 10 minutes, if ETH is below $2,000, tell me", "when BTC falls 5%, sell 20%"), and starts it, run by you, in practice mode (pretend trades). It\'s also saved among their own playbooks, to start again later. Tell the user what it will do in one sentence and confirm first.',
    inputSchema: objectSchema<CreateInput>(
      {
        name: {
          type: 'string',
          description: 'A short name, e.g. "ETH dip alert"',
          maxLength: 80,
        },
        summary: {
          type: 'string',
          description: 'One line on what it is for (optional)',
          maxLength: 200,
        },
        definition: DEFINITION,
        steps: STEPS,
      },
      ['name', 'definition'],
    ),
  })
  async create({ name, summary, definition, steps }: CreateInput) {
    const { user, reply } = await this.caller();
    try {
      const own = await this.playbooks.createCustom(
        user,
        reply.organisationId,
        { name, summary, definition: parsed(definition) },
      );
      try {
        const p = await this.playbooks.start(user, reply.organisationId, {
          agentId: reply.agentId,
          template: own.key,
          steps,
        });
        return started(p);
      } catch (error) {
        // Not started (e.g. too many running): it isn't kept half-made.
        await this.playbooks.removeCustom(
          user,
          reply.organisationId,
          own.custom.id,
        );
        throw error;
      }
    } catch (error) {
      return { error: problem(error) };
    }
  }

  @AgentFunction({
    name: 'playbook_update',
    description:
      'Changes one of the user\'s playbooks as they ask, in plain words: its settings (the fields from playbook_catalog, e.g. everyMinutes 10 or a new time; the rest stay), its name, its mode (trading ones: inform, practice or live), what happens after each report (steps), or, for one of their own ("custom:…" template), what it does (definition, in full). Done at once, from its next run: say what changed. Only what is given changes.',
    inputSchema: objectSchema<UpdateInput>(
      {
        playbookId: PLAYBOOK_ID,
        name: NAME,
        mode: MODE,
        steps: STEPS,
        definition: {
          ...DEFINITION,
          description: `Only for the user's own playbooks: what it does, in full. ${(DEFINITION as { description: string }).description}`,
        },
        ...SETTINGS,
      },
      ['playbookId'],
    ),
  })
  async update({
    playbookId,
    name,
    mode,
    steps,
    definition,
    ...settings
  }: UpdateInput) {
    const { user, reply } = await this.caller();
    try {
      const fields = definition
        ? parsed(definition)
        : Object.keys(settings).length
          ? settings
          : undefined;
      const p = await this.playbooks.update(
        user,
        reply.organisationId,
        playbookId,
        { name, mode, steps, settings: fields },
      );
      return {
        updated: true,
        name: p.name,
        sentence: p.sentence,
        mode: p.mode,
        steps: p.steps,
        status: p.status,
        next: p.nextRunAt,
      };
    } catch (error) {
      return { error: problem(error) };
    }
  }

  @AgentFunction({
    name: 'playbook_list',
    description:
      "The user's playbooks (any agent's): id, name, the playbook it is (template), the sentence with its settings, what happens after each report, which agent runs it, mode (inform, practice or live), status (active, paused or done), when it runs next and what it did last.",
    inputSchema: objectSchema<Record<string, never>>({}, []),
  })
  async list() {
    const { user, reply } = await this.caller();
    const rows = await this.playbooks.list(user, reply.organisationId);
    return {
      playbooks: rows.map((p) => ({
        id: p.id,
        name: p.name,
        template: p.template,
        sentence: p.sentence,
        settings: p.settings,
        steps: p.steps,
        agent: p.agent.name,
        mode: p.mode,
        status: p.status,
        next: p.nextRunAt,
        last: p.lastEvent?.text ?? null,
      })),
    };
  }

  @AgentFunction({
    name: 'playbook_pause',
    description:
      'Pauses a playbook when the user asks: it does nothing until resumed. Done at once.',
    inputSchema: which,
  })
  async pause({ playbookId }: Which) {
    return this.set(playbookId, true);
  }

  @AgentFunction({
    name: 'playbook_resume',
    description:
      "Resumes a paused playbook when the user asks (a safety net that went off watches from today's price). Done at once.",
    inputSchema: which,
  })
  async resume({ playbookId }: Which) {
    return this.set(playbookId, false);
  }

  private async set(playbookId: string, paused: boolean) {
    const { user, reply } = await this.caller();
    try {
      const p = await this.playbooks.update(
        user,
        reply.organisationId,
        playbookId,
        { paused },
      );
      return { name: p.name, status: p.status, next: p.nextRunAt };
    } catch (error) {
      return { error: problem(error) };
    }
  }

  private async caller() {
    const reply = currentReply();
    const user = await this.users.findById(reply.userId);
    if (!user) throw new Error("The user's account is gone.");
    return { user, reply };
  }
}

function started(p: {
  id: string;
  name: string;
  sentence: string;
  mode: string;
  nextRunAt: string | null;
}) {
  return {
    started: true,
    id: p.id,
    name: p.name,
    sentence: p.sentence,
    mode: p.mode,
    next: p.nextRunAt,
  };
}

/** The definition the model wrote, as an object; a message it can fix if not. */
function parsed(json: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('definition must be valid JSON.');
  }
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    throw new Error('definition must be a JSON object.');
  return value as Record<string, unknown>;
}

function problem(error: unknown): string {
  if (error instanceof NotFoundException) return NOT_FOUND;
  return error instanceof Error ? error.message : 'Something went wrong.';
}
