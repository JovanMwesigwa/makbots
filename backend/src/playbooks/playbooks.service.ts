import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { ChatRealtime, snapshotOf } from '../conversations/chat-realtime.js';
import { ChatService } from '../conversations/chat.service.js';
import { ConversationsService } from '../conversations/conversations.service.js';
import { Notifiers } from '../conversations/notifiers.js';
import {
  ReplyOutlets,
  type WrittenTo,
} from '../conversations/reply-outlets.js';
import { ConnectionsService } from '../integrations/connections/connections.service.js';
import { isConnected, providersOf } from '../integrations/integration.js';
import { INTEGRATIONS } from '../integrations/registry.js';
import {
  MessageRole,
  MessageStatus,
  PlaybookMode,
} from '../generated/prisma/enums.js';
import type { Playbook, Prisma } from '../generated/prisma/client.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { nextRun } from '../schedules/schedule-timing.js';
import { UsersService, type PublicUser } from '../users/users.service.js';
import type {
  CustomPlaybookDto,
  StartPlaybookDto,
  UpdateCustomPlaybookDto,
  UpdatePlaybookDto,
} from './dto/playbook.dto.js';
import { CUSTOM, customInfo, settleDefinition } from './custom-playbook.js';
import { PlaybookQueue, type PlaybookDue } from './playbook-queue.js';
import {
  andList,
  describe,
  SettingsProblem,
  type PlaybookTemplate,
  type RunResult,
} from './playbook-templates.js';
import {
  catalog,
  isTrading,
  modesOf,
  templateNamed,
  tradingRequest,
  type TradingTemplate,
} from './trading-playbooks.js';
import { PlaybookTradingFeeds } from './trading-feeds.js';
import { modeWord, type TradingMode } from './trading-scope.js';
import { ToolInputError } from '../integrations/integration-tools.js';
import {
  agentRequest,
  directSteps,
  MAX_STEPS,
  stepsOf,
  type PlaybookStep,
  type StepApp,
  type StepAppChoice,
} from './playbook-steps.js';
import { PriceFeeds, type FeedToken } from './price-feeds.js';

/** The kinds of app that tell people things: offered as steps even before they're set up. */
const TELLING: string[] = ['chat', 'email'];

/** Playbooks a user may have in one organisation. */
const MAX_PLAYBOOKS = 20;
/** Playbooks of their own a user may build in one organisation. */
const MAX_CUSTOM = 30;

/** A catalog key's template: "custom" is the user's own. */
const templateFor = (key: string) =>
  key === 'custom' ? CUSTOM : templateNamed(key);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AGENT = { select: { id: true, name: true, avatar: true, role: true } };
type WithAgent = Playbook & {
  agent: { id: string; name: string; avatar: string | null; role: string };
};
type Json = Record<string, unknown>;

/** A run this late (its time long past, nothing ran) has stopped coming: the sweep plans it again. */
const SWEEP_LATE = 15 * 60_000;
/** One missed by less than this still runs (late); by more, it waits for its next time. */
const CATCH_UP = 3 * 3600_000;

/**
 * Playbooks: ready-made strategies (the catalog, PLAYBOOK_TEMPLATES) a user
 * gives one of their agents, with their own settings. Deterministic code
 * runs them on their timetable, through Inngest (PlaybookRunFunction), and
 * each reports in its own conversation with the agent, as the agent. The
 * investing ones run in practice mode (real prices, pretend trades). The
 * trading ones (trading-playbooks.ts) are agentic, trigger-gated: code
 * watches for their trigger, then asks the agent in their chat, to inform,
 * trade on paper or trade live (held to that in code: trading-scope.ts).
 */
@Injectable()
export class PlaybooksService {
  private readonly logger = new Logger(PlaybooksService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly conversations: ConversationsService,
    private readonly realtime: ChatRealtime,
    private readonly prices: PriceFeeds,
    private readonly queue: PlaybookQueue,
    private readonly notifiers: Notifiers,
    private readonly chat: ChatService,
    private readonly users: UsersService,
    private readonly connections: ConnectionsService,
    private readonly feeds: PlaybookTradingFeeds,
    outlets: ReplyOutlets,
  ) {
    // A trading playbook's answer goes on to its Telegram, Slack.
    outlets.register((reply) => this.forward(reply));
  }

  /**
   * The apps steps after a report can use: the user's connected and paired
   * ones (ready), then the ones that tell people things (Telegram, Slack,
   * email) not set up yet, to set up in Apps, so they're never missing.
   */
  async apps(
    user: PublicUser,
    organisationId: string,
  ): Promise<StepAppChoice[]> {
    await this.member(user, organisationId);
    const ready = await this.stepApps(user.id, organisationId);
    const has = new Set(ready.map((a) => a.key));
    const direct = new Set(this.notifiers.all().map((n) => n.key));
    const toSetUp = new Map<string, StepAppChoice>();
    for (const app of [
      ...this.notifiers.all(),
      ...INTEGRATIONS.filter((i) => TELLING.includes(i.category)),
    ])
      if (!has.has(app.key) && !toSetUp.has(app.key))
        toSetUp.set(app.key, {
          key: app.key,
          name: app.name,
          direct: direct.has(app.key),
          tools: INTEGRATIONS.some((i) => i.key === app.key),
          ready: false,
        });
    return [...ready.map((a) => ({ ...a, ready: true })), ...toSetUp.values()];
  }

  private async stepApps(
    userId: string,
    organisationId: string,
  ): Promise<StepApp[]> {
    const [connections, direct] = await Promise.all([
      this.connections.list(userId),
      this.notifiers.ready(userId, organisationId),
    ]);
    const apps = new Map<string, StepApp>();
    for (const integration of INTEGRATIONS)
      if (
        connections.some(
          (c) =>
            providersOf(integration).includes(c.provider) &&
            isConnected(integration, c.scopes),
        )
      )
        apps.set(integration.key, {
          key: integration.key,
          name: integration.name,
          direct: false,
          tools: true,
        });
    for (const d of direct)
      apps.set(d.key, {
        key: d.key,
        name: apps.get(d.key)?.name ?? d.name,
        direct: true,
        tools: apps.get(d.key)?.tools ?? false,
      });
    return [...apps.values()];
  }

  /** The steps after each report, checked: each app connected, each one said what to do. */
  private async steps(
    user: PublicUser,
    organisationId: string,
    dto: { steps?: PlaybookStep[] },
  ): Promise<{ steps?: Prisma.InputJsonValue }> {
    if (!dto.steps) return {};
    const steps = stepsOf(dto.steps).slice(0, MAX_STEPS);
    if (!steps.length) return { steps: [] };
    const apps = await this.stepApps(user.id, organisationId);
    for (const step of steps) {
      const app = apps.find((a) => a.key === step.app);
      if (!app)
        throw new BadRequestException(
          `${INTEGRATIONS.find((i) => i.key === step.app)?.name ?? this.notifiers.all().find((n) => n.key === step.app)?.name ?? 'That app'} isn't set up yet. Set it up in Apps first.`,
        );
      if (step.instruction && !app.tools)
        throw new BadRequestException(
          `${app.name} just gets the report: leave what to do with it empty.`,
        );
      if (!step.instruction && !app.direct)
        throw new BadRequestException(
          `Say what to do with ${app.name} after each report.`,
        );
    }
    return { steps: steps as unknown as Prisma.InputJsonValue };
  }

  /** The catalog: the ready-made playbooks, then the user's own, newest first. */
  async catalog(user: PublicUser, organisationId: string) {
    await this.member(user, organisationId);
    const own = await this.prisma.customPlaybook.findMany({
      where: { userId: user.id, organisationId },
      orderBy: { createdAt: 'desc' },
    });
    return [
      ...catalog(),
      ...own.map((c) => ({ ...customInfo(c), modes: ['practice'] })),
    ];
  }

  /** Builds a playbook of the user's own, to give agents. */
  async createCustom(
    user: PublicUser,
    organisationId: string,
    dto: CustomPlaybookDto,
  ) {
    await this.member(user, organisationId);
    const count = await this.prisma.customPlaybook.count({
      where: { userId: user.id, organisationId },
    });
    if (count >= MAX_CUSTOM)
      throw new BadRequestException(
        `You can have up to ${MAX_CUSTOM} playbooks of your own. Delete one first.`,
      );
    const row = await this.prisma.customPlaybook.create({
      data: {
        organisationId,
        userId: user.id,
        name: dto.name.trim(),
        summary: dto.summary?.trim() || null,
        definition: definitionOf(
          dto.definition,
        ) as unknown as Prisma.InputJsonValue,
      },
    });
    return customInfo(row);
  }

  /** Changes one; the ones already running keep what they started with. */
  async updateCustom(
    user: PublicUser,
    organisationId: string,
    id: string,
    dto: UpdateCustomPlaybookDto,
  ) {
    await this.ownedCustom(user, organisationId, id);
    const row = await this.prisma.customPlaybook.update({
      where: { id },
      data: {
        ...(dto.name !== undefined && { name: dto.name.trim() }),
        ...(dto.summary !== undefined && {
          summary: dto.summary.trim() || null,
        }),
        ...(dto.definition !== undefined && {
          definition: definitionOf(
            dto.definition,
          ) as unknown as Prisma.InputJsonValue,
        }),
      },
    });
    return customInfo(row);
  }

  /** Deletes one; the ones already running carry on. */
  async removeCustom(user: PublicUser, organisationId: string, id: string) {
    await this.ownedCustom(user, organisationId, id);
    await this.prisma.customPlaybook.delete({ where: { id } });
  }

  /** The user's playbooks in the organisation, newest first. */
  async list(user: PublicUser, organisationId: string) {
    await this.member(user, organisationId);
    const rows = await this.prisma.playbook.findMany({
      where: { userId: user.id, organisationId },
      include: { agent: AGENT },
      orderBy: { createdAt: 'desc' },
    });
    const last = await this.lastEvents(rows.map((r) => r.id));
    return rows.map((r) => this.view(r, last.get(r.id) ?? null));
  }

  async start(user: PublicUser, organisationId: string, dto: StartPlaybookDto) {
    await this.conversations.agentFor(user, organisationId, dto.agentId);
    let template = templateNamed(dto.template);
    let input = dto.settings ?? {};
    let customId: string | null = null;
    if (dto.template.startsWith('custom:')) {
      const own = await this.ownedCustom(
        user,
        organisationId,
        dto.template.slice('custom:'.length),
      );
      template = CUSTOM;
      input = { ...(own.definition as Json), name: own.name };
      customId = own.id;
    }
    if (!template)
      throw new BadRequestException("That playbook doesn't exist.");
    const count = await this.prisma.playbook.count({
      where: { userId: user.id, organisationId },
    });
    if (count >= MAX_PLAYBOOKS)
      throw new BadRequestException(
        `You can have up to ${MAX_PLAYBOOKS} playbooks. Stop one first.`,
      );
    const settings = settled(template, input);
    const mode = await this.modeFor(user, dto.agentId, template, dto.mode);
    const delivery = await this.steps(user, organisationId, dto);
    const state = await this.begin(template, settings);
    const now = new Date();
    const next = nextRun(template.timing(settings, now), now);
    if (!next) throw new BadRequestException('Pick a time in the future.');
    const row = await this.prisma.playbook.create({
      data: {
        organisationId,
        userId: user.id,
        agentId: dto.agentId,
        template: template.key,
        customId,
        mode,
        title: titleOf(dto.name),
        ...delivery,
        settings: settings as Prisma.InputJsonValue,
        state: state as Prisma.InputJsonValue,
        nextRunAt: next,
      },
      include: { agent: AGENT },
    });
    try {
      await this.plan({
        playbookId: row.id,
        version: row.version,
        at: next.toISOString(),
      });
    } catch (error) {
      await this.prisma.playbook.delete({ where: { id: row.id } });
      throw error;
    }
    return this.view(row, null);
  }

  /**
   * A playbook the agent offers in the chat ("Turn this into a playbook?"),
   * filled in and checked, but not started: the user adds it with a tap,
   * or edits it first. Nothing runs until then.
   */
  async offer(
    user: PublicUser,
    organisationId: string,
    dto: {
      agentId: string;
      template: string;
      settings?: Json;
      mode?: TradingMode;
      name?: string;
    },
  ) {
    await this.conversations.agentFor(user, organisationId, dto.agentId);
    const template = templateNamed(dto.template);
    if (!template)
      throw new BadRequestException(
        "That playbook doesn't exist: pick one from playbook_catalog.",
      );
    const settings = settled(template, dto.settings ?? {});
    const modes = modesOf(template);
    const mode =
      dto.mode && modes.includes(dto.mode)
        ? dto.mode
        : modes.includes('practice')
          ? 'practice'
          : modes[0];
    return {
      agentId: dto.agentId,
      template: template.key,
      templateName: template.name,
      name: titleOf(dto.name) ?? nameOf(template, settings),
      summary: template.summary,
      sentence: template.sentenceOf?.(settings) ?? describe(template, settings),
      settings,
      mode,
      modes,
      venue: isTrading(template) ? template.trading.venue : null,
      limits: template.limits,
    };
  }

  /** Pauses or resumes it, or changes its settings (which starts it afresh). */
  async update(
    user: PublicUser,
    organisationId: string,
    id: string,
    dto: UpdatePlaybookDto,
  ) {
    const current = await this.owned(user, organisationId, id);
    const template = templateFor(current.template)!;
    const mode = dto.mode
      ? await this.modeFor(user, current.agentId, template, dto.mode)
      : current.mode;
    const delivery = await this.steps(user, organisationId, dto);
    const now = new Date();
    let settings = current.settings as Json;
    let state = current.state as Json;
    const paused = dto.paused ?? current.paused;
    // Watches start again from today's price; tallies (buys, holdings) stay.
    const afresh = async () => {
      const { triggeredAt: _t, fired: _f, ...kept } = state;
      return { ...kept, ...(await this.begin(template, settings)) };
    };
    if (dto.settings) {
      settings = settled(template, { ...settings, ...dto.settings });
      if (template.key !== 'weekly_buy') state = await afresh();
    } else if (dto.mode && dto.mode !== modeWord(current.mode)) {
      // A trading one switched (e.g. paper to live) watches afresh.
      if (isTrading(template)) state = await afresh();
    } else if (current.paused && !paused && state.triggeredAt) {
      // One that went off and stopped: resumed, it goes again.
      state = await afresh();
    }
    const timing = template.timing(settings, now);
    const nextRunAt = paused
      ? null
      : current.paused || dto.settings
        ? nextRun(timing, now)
        : current.nextRunAt;
    const row = await this.prisma.playbook.update({
      where: { id },
      data: {
        ...delivery,
        mode,
        ...(dto.name !== undefined && { title: titleOf(dto.name) }),
        settings: settings as Prisma.InputJsonValue,
        state: state as Prisma.InputJsonValue,
        paused,
        nextRunAt,
        version: { increment: 1 },
      },
      include: { agent: AGENT },
    });
    try {
      await this.queue.changed(id, row.version);
      if (nextRunAt)
        await this.plan({
          playbookId: id,
          version: row.version,
          at: nextRunAt.toISOString(),
        });
    } catch (error) {
      await this.prisma.playbook.update({
        where: { id },
        data: { paused: true, nextRunAt: null, version: { increment: 1 } },
      });
      throw error;
    }
    const last = await this.lastEvents([id]);
    return this.view(row, last.get(id) ?? null);
  }

  /** Stops it for good; its conversation stays, with what it reported. */
  async remove(user: PublicUser, organisationId: string, id: string) {
    const playbook = await this.owned(user, organisationId, id);
    await this.prisma.playbook.delete({ where: { id } });
    await this.queue.changed(id, playbook.version + 1);
  }

  /** What it has done lately, newest first. */
  async events(user: PublicUser, organisationId: string, id: string) {
    await this.owned(user, organisationId, id);
    const rows = await this.prisma.playbookEvent.findMany({
      where: { playbookId: id },
      orderBy: { createdAt: 'desc' },
      take: 30,
    });
    return rows.map(eventView);
  }

  /**
   * A planned run has come due (PlaybookRunFunction): it runs, unless the
   * playbook has changed since, and the next time is answered, to plan.
   */
  async due(due: PlaybookDue): Promise<PlaybookDue | null> {
    const playbook = await this.prisma.playbook.findUnique({
      where: { id: due.playbookId },
    });
    if (!playbook || playbook.paused || playbook.version !== due.version)
      return null;
    const { finished } = await this.run(playbook);
    if (finished) return null;
    const template = templateFor(playbook.template)!;
    const at = new Date(due.at);
    // Intervals count on from this run's own time (what it was planned
    // from), so the next is a whole interval later, never a moment after.
    const from = at > new Date() ? at : new Date();
    const next = nextRun(
      template.timing(playbook.settings as Json, from),
      from,
    );
    await this.prisma.playbook.updateMany({
      where: { id: playbook.id, version: due.version },
      data: { nextRunAt: next },
    });
    return next
      ? {
          playbookId: playbook.id,
          version: due.version,
          at: next.toISOString(),
        }
      : null;
  }

  /**
   * Playbooks whose runs stopped coming (a run that failed past its
   * retries, a next time that couldn't be planned): planned again, as a new
   * version, so a late run of the old chain finds itself stale. One missed
   * by a little runs now; by more, at its next time. Answers how many.
   */
  async sweep(now = new Date()): Promise<number> {
    const late = await this.prisma.playbook.findMany({
      where: {
        paused: false,
        nextRunAt: { lt: new Date(now.getTime() - SWEEP_LATE) },
      },
      take: 200,
    });
    for (const playbook of late) {
      const template = templateFor(playbook.template);
      if (!template) continue;
      const missed = now.getTime() - playbook.nextRunAt!.getTime();
      const at =
        missed < CATCH_UP
          ? now
          : nextRun(template.timing(playbook.settings as Json, now), now);
      const row = await this.prisma.playbook.update({
        where: { id: playbook.id },
        data: { nextRunAt: at, version: { increment: 1 } },
      });
      this.logger.warn(
        `Playbook ${playbook.id} was ${Math.round(missed / 60_000)} min late: planned again`,
      );
      await this.queue.changed(playbook.id, row.version);
      if (at)
        await this.queue.plan({
          playbookId: playbook.id,
          version: row.version,
          at: at.toISOString(),
        });
    }
    return late.length;
  }

  async plan(due: PlaybookDue): Promise<void> {
    try {
      await this.queue.plan(due);
    } catch (error) {
      this.logger.warn(
        `Couldn't plan playbook ${due.playbookId}: ${String(error)}`,
      );
      throw new ServiceUnavailableException(
        "Couldn't reach the scheduler. Try again in a moment.",
      );
    }
  }

  /** One run: the template decides, the result is kept and reported. True once it's finished. */
  /**
   * Runs it now, whatever its timetable (even paused): a test, or a look.
   * What it did is reported in its chat as usual; its next run stays as it was.
   */
  async runNow(user: PublicUser, organisationId: string, id: string) {
    const playbook = await this.owned(user, organisationId, id);
    const ran = await this.run(playbook, true);
    if (ran.finished) await this.queue.changed(id, playbook.version + 1);
    const [row] = await this.prisma.playbook.findMany({
      where: { id },
      include: { agent: AGENT },
    });
    const last = await this.lastEvents([id]);
    return {
      /** What it said in its chat; or, a watch with nothing to say, that it checked. */
      text: ran.text ?? 'Checked just now: nothing to act on yet.',
      reported: !ran.failed && ran.text !== null && !ran.quiet,
      failed: ran.failed,
      playbook: this.view(row, last.get(id) ?? null),
    };
  }

  /** One run: the template decides, the result is kept and reported. */
  private async run(
    playbook: Playbook,
    /** Run now: a trading one on a timetable goes at once (its check says). */
    force = false,
  ): Promise<{
    finished: boolean;
    text: string | null;
    failed: boolean;
    /** It looked and had nothing to say: text says what it saw. */
    quiet?: boolean;
  }> {
    const template = templateFor(playbook.template)!;
    if (isTrading(template)) return this.runTrading(playbook, template, force);
    const settings = playbook.settings as Json;
    const tokens = template.tokens(settings);
    let result: RunResult;
    let unread = tokens;
    try {
      const prices = await this.prices.prices(tokens);
      unread = tokens.filter((t) => !prices.has(t));
      // One that only tells prices goes with those it has; one that acts needs them all.
      if (
        unread.length &&
        (!template.partial || unread.length === tokens.length)
      )
        throw new Error(`No price for ${unread.join(', ')}`);
      result = template.run({
        settings,
        state: playbook.state as Json,
        prices,
        now: new Date(),
      });
    } catch (error) {
      this.logger.warn(`Playbook ${playbook.id} run: ${String(error)}`);
      await this.prisma.playbookEvent.create({
        data: {
          playbookId: playbook.id,
          kind: 'failed',
          detail: { note: `Couldn't read ${pricesWords(unread)}.` },
        },
      });
      // A watch tries again in a few minutes; a timed run says it missed.
      const name = playbook.title ?? nameOf(template, settings);
      const watching = template.timing(settings, playbook.createdAt).repeat;
      if (template.key !== 'safety_net' && watching !== 'interval')
        await this.report(playbook, template, {
          text: `I couldn't read ${pricesWords(unread)} just now, so I skipped ${name} this time. I'll try again next time.`,
          card: {
            title: `${name}: skipped`,
            tone: 'neutral',
            lines: [
              {
                label: 'Why',
                value: `Couldn't read ${pricesWords(unread)}`,
              },
            ],
          },
        });
      return {
        finished: false,
        text: `Couldn't read ${pricesWords(unread)} just now. Try again in a moment.`,
        failed: true,
      };
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.playbook.update({
        where: { id: playbook.id },
        data: {
          state: result.state as Prisma.InputJsonValue,
          lastRunAt: new Date(),
          ...(result.finished && {
            paused: true,
            nextRunAt: null,
            version: { increment: 1 },
          }),
        },
      });
      if (result.report)
        await tx.playbookEvent.create({
          data: {
            playbookId: playbook.id,
            kind: result.kind,
            detail: { text: result.text, card: result.card },
          },
        });
    });
    if (result.report) await this.report(playbook, template, result);
    return {
      finished: !!result.finished,
      text: result.report ? result.text : null,
      failed: false,
    };
  }

  /**
   * Posts a report in the playbook's conversation, as the agent: its words,
   * and a card (a `data-playbook` part) the chat shows.
   */
  private async report(
    playbook: Playbook,
    template: PlaybookTemplate,
    result: Pick<RunResult, 'text' | 'card'>,
    /** Its steps after it (a trading one asks the agent itself). */
    then = true,
  ) {
    const id = playbook.conversationId;
    const name = playbook.title ?? nameOf(template, playbook.settings as Json);
    const parts = [
      { type: 'text', text: result.text },
      {
        type: 'data-playbook',
        data: {
          playbookId: playbook.id,
          template: template.key,
          name,
          mode: modeWord(playbook.mode),
          ...result.card,
        },
      },
    ];
    const message = await this.prisma.$transaction(async (tx) => {
      const exists = await tx.conversation.findUnique({
        where: { id },
        select: { id: true },
      });
      if (!exists)
        await tx.conversation.create({
          data: {
            id,
            organisationId: playbook.organisationId,
            agentId: playbook.agentId,
            userId: playbook.userId,
            title: name,
          },
        });
      const row = await tx.message.create({
        data: {
          conversationId: id,
          role: MessageRole.ASSISTANT,
          parts: parts as Prisma.InputJsonValue,
          status: MessageStatus.DONE,
          metadata: { playbookId: playbook.id },
          tokenEstimate: Math.ceil(result.text.length / 4),
        },
        select: { id: true },
      });
      await tx.conversation.update({
        where: { id },
        data: { lastMessageAt: new Date() },
      });
      return row;
    });
    const saved = await this.conversations.message(message.id);
    if (saved)
      await this.realtime
        .publish(id, snapshotOf(saved))
        .catch((error: unknown) =>
          this.logger.warn(`Playbook report not pushed: ${String(error)}`),
        );
    if (then) await this.sendOn(playbook, name, result);
  }

  /**
   * After a report, its steps: sent on to the apps that just pass it on
   * (the user's paired Telegram, Slack), then the agent asked to do the
   * rest, in the playbook's chat, as a message from the user: it uses each
   * app's tools, asking first as always.
   */
  private async sendOn(
    playbook: Playbook,
    name: string,
    result: Pick<RunResult, 'text' | 'card'>,
  ) {
    const steps = stepsOf(playbook.steps);
    if (!steps.length) return;
    await this.sendDirect(playbook, name, result);
    const request = agentRequest(
      steps,
      (key) => INTEGRATIONS.find((i) => i.key === key)?.name ?? key,
      name,
      result.text,
    );
    if (!request) return;
    const user = await this.users.findById(playbook.userId);
    if (!user) return;
    try {
      await this.chat.send(
        user,
        playbook.organisationId,
        playbook.agentId,
        playbook.conversationId,
        request,
        (playbook.settings as Json).timeZone as string | undefined,
      );
    } catch (error) {
      // Still answering the last one: this report's steps are skipped.
      this.logger.warn(
        `Playbook ${playbook.id} steps not started: ${String(error)}`,
      );
    }
  }

  /**
   * A reply written in a trading playbook's chat: an answer to what it last
   * asked its agent (the first reply, and any after an approval) goes on to
   * the apps that pass its reports on (Telegram, Slack), in words, as cards
   * don't show there. Replies to the user's own messages there stay there.
   */
  private async forward({ conversationId, messageId }: WrittenTo) {
    const playbook = await this.prisma.playbook.findUnique({
      where: { conversationId },
    });
    const asked = playbook && (playbook.state as Json).asked;
    if (!playbook || typeof asked !== 'string') return;
    const steps = directSteps(stepsOf(playbook.steps));
    if (!steps.length) return;
    const message = await this.prisma.message.findUnique({
      where: { id: messageId },
      select: { parts: true, createdAt: true, role: true },
    });
    if (!message || message.role !== MessageRole.ASSISTANT) return;
    // The message it answers: the user's last before it.
    const question = await this.prisma.message.findFirst({
      where: {
        conversationId,
        role: MessageRole.USER,
        createdAt: { lte: message.createdAt },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true },
    });
    if (question?.id !== asked) return;
    const parts = (Array.isArray(message?.parts) ? message.parts : []) as {
      type?: string;
      text?: string;
    }[];
    const text = parts
      .filter((p) => p.type === 'text' && p.text)
      .map((p) => p.text)
      .join('\n\n')
      .trim();
    if (!text) return;
    const template = templateFor(playbook.template);
    const name =
      playbook.title ??
      (template ? nameOf(template, playbook.settings as Json) : 'Playbook');
    for (const step of steps)
      await this.notifiers.send(
        step.app,
        playbook.userId,
        playbook.organisationId,
        `${name}\n${text}`,
      );
  }

  /** The report, sent on to the apps that just pass it on (the user's paired Telegram, Slack). */
  private async sendDirect(
    playbook: Playbook,
    name: string,
    result: Pick<RunResult, 'text' | 'card'>,
  ) {
    const steps = directSteps(stepsOf(playbook.steps));
    if (!steps.length) return;
    const mode = { live: '', practice: ' (practice)', inform: '' }[
      modeWord(playbook.mode)
    ];
    const lines = result.card.lines.map((l) => `${l.label}: ${l.value}`);
    const text = [`${name}${mode}`, result.text, ...lines].join('\n');
    for (const step of steps)
      await this.notifiers.send(
        step.app,
        playbook.userId,
        playbook.organisationId,
        text,
      );
  }

  /**
   * The mode it runs in: trading playbooks inform, practise or trade live;
   * the others practise. Live needs the agent's trading rules first, which
   * every live order is checked against.
   */
  private async modeFor(
    user: PublicUser,
    agentId: string,
    template: PlaybookTemplate,
    asked?: TradingMode,
  ): Promise<PlaybookMode> {
    const modes = modesOf(template);
    // Practice unless asked, or its own mode when it has only one (a digest informs).
    const wanted =
      asked ?? (modes.includes('practice') ? 'practice' : modes[0]);
    if (!modes.includes(wanted))
      throw new BadRequestException(
        modes.length === 1
          ? `This playbook runs in ${modes[0] === 'inform' ? 'inform' : 'practice'} mode only.`
          : `This playbook runs in ${modes.join(', ')} mode.`,
      );
    if (wanted === 'live' && isTrading(template)) {
      const where = { userId: user.id, agentId };
      const rules =
        template.trading.venue === 'perps'
          ? await this.prisma.perpsRules.findFirst({ where })
          : await this.prisma.predictionRules.findFirst({ where });
      if (!rules)
        throw new BadRequestException(
          template.trading.venue === 'perps'
            ? "Live trading needs this agent's trading rules first: ask it to set your perps rules (markets, leverage, sizes), then switch to live."
            : "Live betting needs this agent's betting rules first: ask it to set your prediction rules (a bet, a day, all open bets), then switch to live.",
        );
    }
    return wanted === 'live'
      ? PlaybookMode.LIVE
      : wanted === 'inform'
        ? PlaybookMode.INFORM
        : PlaybookMode.PRACTICE;
  }

  /**
   * A trading playbook's run: code checks its trigger (no model); when it
   * fires, it says so in its chat, and asks the agent there to read the
   * markets and decide, within its job and mode (held in code:
   * trading-scope.ts).
   */
  private async runTrading(
    playbook: Playbook,
    template: TradingTemplate,
    force = false,
  ): Promise<{
    finished: boolean;
    text: string | null;
    failed: boolean;
    quiet?: boolean;
  }> {
    const settings = playbook.settings as Json;
    const mode = modeWord(playbook.mode);
    const name = playbook.title ?? nameOf(template, settings);
    let checked: Awaited<ReturnType<TradingTemplate['trading']['check']>>;
    try {
      checked = await template.trading.check({
        settings,
        state: playbook.state as Json,
        now: new Date(),
        feeds: this.feeds,
        force,
      });
    } catch (error) {
      this.logger.warn(`Playbook ${playbook.id} check: ${String(error)}`);
      await this.prisma.playbookEvent.create({
        data: {
          playbookId: playbook.id,
          kind: 'failed',
          detail: { note: "Couldn't read the markets." },
        },
      });
      return {
        finished: false,
        text: "Couldn't read the markets just now. Try again in a moment.",
        failed: true,
      };
    }
    const previous = playbook.state as Json;
    const { signal } = checked;
    const result = signal && {
      text: `${signal.headline}. ${mode === 'inform' ? "I'm taking a look." : "I'm looking at whether to trade it."}`,
      card: {
        title: `${name}: ${signal.headline}`,
        tone: 'alert' as const,
        lines: signal.lines,
      },
    };
    await this.prisma.$transaction(async (tx) => {
      await tx.playbook.update({
        where: { id: playbook.id },
        data: {
          // What it last asked its agent stays, for answers still coming.
          state: {
            ...checked.state,
            ...(previous.asked !== undefined && { asked: previous.asked }),
          } as Prisma.InputJsonValue,
          lastRunAt: new Date(),
        },
      });
      if (result)
        await tx.playbookEvent.create({
          data: {
            playbookId: playbook.id,
            kind: 'alert',
            detail: result as unknown as Prisma.InputJsonValue,
          },
        });
    });
    if (!signal || !result)
      return {
        finished: false,
        text: checked.note
          ? `Checked just now: ${checked.note} Nothing to act on yet.`
          : null,
        failed: false,
        quiet: true,
      };
    // Its Telegram, Slack get the agent's answer (forward), not this alert.
    await this.report(playbook, template, result, false);
    const after = agentRequest(
      stepsOf(playbook.steps),
      (key) => INTEGRATIONS.find((i) => i.key === key)?.name ?? key,
      name,
      `${signal.headline}, and what you decided`,
    );
    // Its report goes on by itself to these (Telegram, Slack), where cards don't show.
    const passOn = directSteps(stepsOf(playbook.steps)).map(
      (s) => this.notifiers.all().find((n) => n.key === s.app)?.name ?? s.app,
    );
    const request = [
      tradingRequest(template, name, settings, mode, signal),
      ...(passOn.length
        ? [
            `Your answer is also sent to me on ${andList(passOn)}, where cards don't show: name each pick in a short line too (the market, the setup or the odds, the level), then what stands out.`,
          ]
        : []),
      ...(after ? ['', after] : []),
    ].join('\n');
    const user = await this.users.findById(playbook.userId);
    try {
      if (!user) throw new Error('No user');
      const turn = await this.chat.send(
        user,
        playbook.organisationId,
        playbook.agentId,
        playbook.conversationId,
        request,
        settings.timeZone as string | undefined,
      );
      // What it asked: the answers to it are passed on once written (forward).
      await this.prisma.playbook.update({
        where: { id: playbook.id },
        data: {
          state: {
            ...checked.state,
            asked: turn.userMessage.id,
          } as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      // Still answering the last one (or no model): this time is skipped.
      this.logger.warn(
        `Playbook ${playbook.id} agent not asked: ${String(error)}`,
      );
      await this.prisma.playbookEvent.create({
        data: {
          playbookId: playbook.id,
          kind: 'skipped',
          detail: {
            note: "Your agent was still busy in this chat, so it didn't look this time.",
          },
        },
      });
      // No answer coming: the alert goes on instead.
      await this.sendDirect(playbook, name, result);
    }
    return { finished: false, text: result.text, failed: false };
  }

  /** Its starting state: prices it needs are read now. */
  private async begin(template: PlaybookTemplate, settings: Json) {
    if (isTrading(template))
      try {
        return await template.trading.begin(settings, this.feeds);
      } catch (error) {
        // A market that isn't there: the user can fix it.
        if (error instanceof ToolInputError)
          throw new BadRequestException(error.message);
        this.logger.warn(`Trading playbook start: ${String(error)}`);
        throw new ServiceUnavailableException(
          "Couldn't read the markets just now. Try again in a moment.",
        );
      }
    try {
      return await template.begin(settings, async (token: FeedToken) => {
        const prices = await this.prices.prices([token]);
        const price = prices.get(token);
        if (!price) throw new Error(`No price for ${token}`);
        return price.usd;
      });
    } catch (error) {
      this.logger.warn(`Playbook start: ${String(error)}`);
      throw new ServiceUnavailableException(
        "Couldn't read prices just now. Try again in a moment.",
      );
    }
  }

  private async member(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
  }

  private async owned(user: PublicUser, organisationId: string, id: string) {
    await this.member(user, organisationId);
    const playbook = UUID.test(id)
      ? await this.prisma.playbook.findFirst({
          where: { id, userId: user.id, organisationId },
        })
      : null;
    if (!playbook) throw new NotFoundException('Playbook not found');
    return playbook;
  }

  private async ownedCustom(
    user: PublicUser,
    organisationId: string,
    id: string,
  ) {
    await this.member(user, organisationId);
    const row = UUID.test(id)
      ? await this.prisma.customPlaybook.findFirst({
          where: { id, userId: user.id, organisationId },
        })
      : null;
    if (!row) throw new NotFoundException('Playbook not found');
    return row;
  }

  private async lastEvents(ids: string[]) {
    if (!ids.length) return new Map<string, ReturnType<typeof eventView>>();
    const rows = await this.prisma.playbookEvent.findMany({
      where: { playbookId: { in: ids } },
      orderBy: { createdAt: 'desc' },
      distinct: ['playbookId'],
    });
    return new Map(rows.map((r) => [r.playbookId, eventView(r)]));
  }

  private view(row: WithAgent, lastEvent: ReturnType<typeof eventView> | null) {
    const template = templateFor(row.template)!;
    const settings = row.settings as Json;
    const state = row.state as Json;
    return {
      id: row.id,
      template: row.template,
      /** The user's own playbook it came from (custom), if it's still there. */
      customId: row.customId,
      name: row.title ?? nameOf(template, settings),
      /** Whether the user renamed it (name is then theirs). */
      renamed: row.title !== null,
      /** The sentence with its settings, e.g. "Every Monday at 09:00, buy $25 of ETH…". */
      sentence: template.sentenceOf?.(settings) ?? describe(template, settings),
      settings,
      agent: row.agent,
      mode: modeWord(row.mode),
      /** The modes it can run in (trading ones: inform, practice, live). */
      modes: modesOf(template),
      /** Trading ones: perps or predictions. */
      venue: isTrading(template) ? template.trading.venue : null,
      /** What happens after each report, in order. */
      steps: stepsOf(row.steps),
      /** active, paused, or done (a safety net that went off). */
      status: row.paused ? (state.triggeredAt ? 'done' : 'paused') : 'active',
      nextRunAt: row.nextRunAt?.toISOString() ?? null,
      lastRunAt: row.lastRunAt?.toISOString() ?? null,
      lastEvent,
      /** Where it reports, once it has. */
      conversationId: lastEvent ? row.conversationId : null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}

function eventView(e: {
  id: string;
  kind: string;
  detail: unknown;
  createdAt: Date;
}) {
  const d = e.detail as { text?: string; note?: string; card?: unknown };
  return {
    id: e.id,
    kind: e.kind,
    text: d.text ?? d.note ?? '',
    card: d.card ?? null,
    at: e.createdAt.toISOString(),
  };
}

function settled(template: PlaybookTemplate, input: Json): Json {
  try {
    return template.settle(input);
  } catch (error) {
    if (error instanceof SettingsProblem)
      throw new BadRequestException(error.message);
    throw error;
  }
}

const nameOf = (template: PlaybookTemplate, settings: Json) =>
  template.nameOf?.(settings) ?? template.name;

/** A definition from the builder, checked. */
function definitionOf(input: Record<string, unknown>) {
  try {
    return settleDefinition(input);
  } catch (error) {
    if (error instanceof SettingsProblem)
      throw new BadRequestException(error.message);
    throw error;
  }
}

/** "the SOL price", "the ETH and SOL prices"; "prices" if it's not known which. */
function pricesWords(tokens: string[]) {
  if (!tokens.length) return 'prices';
  return `the ${andList(tokens)} price${tokens.length > 1 ? 's' : ''}`;
}

/** The name the user gave it, tidied; empty: back to the playbook's own. */
const titleOf = (name?: string) => name?.trim().replace(/\s+/g, ' ') || null;
