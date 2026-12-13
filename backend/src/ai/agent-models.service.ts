import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { APICallError, type LanguageModel } from 'ai';
import { languageModel } from './language-model.js';
import type { AiProvider } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { PROVIDER_DEFINITIONS } from './ai-providers.js';
import {
  listProviderModels,
  markModelUnavailable,
  rankModels,
} from './provider-model-lists.js';
import { workingModel } from './working-model.js';

/** Backup models tried when the chosen one is overloaded or down. */
const MAX_FALLBACKS = 2;

/**
 * Moving to another model helps when the provider is overloaded, down, slow
 * or rate limiting this model, not when the request itself is wrong (a bad
 * key, a model that doesn't exist, a malformed message).
 */
export function isAvailabilityError(error: unknown): boolean {
  if (!APICallError.isInstance(error)) return true; // network failures, timeouts
  const status = error.statusCode;
  return (
    status === undefined || status === 408 || status === 429 || status >= 500
  );
}

export interface ResolvedModel {
  /** Pass as `model` to `AiService.generateText()` / `streamText()` / `generateObject()`. */
  model: LanguageModel;
  provider: AiProvider;
  modelId: string;
}

/**
 * The models agents run on. Each organisation brings its own API key, so a
 * model is built per call from the agent's provider and model (or the
 * organisation's default) and the organisation's decrypted key:
 *
 *   const { model } = await this.agentModels.forAgent(agentId);
 *   await this.ai.generateText({ model, instructions, prompt });
 *
 * Callers authorize first: this reads keys without checking who asks.
 */
@Injectable()
export class AgentModels {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  /** The agent's own provider and model, else its organisation's default. */
  async forAgent(agentId: string): Promise<ResolvedModel> {
    const agent = await this.prisma.agent.findUnique({
      where: { id: agentId },
      select: {
        name: true,
        organisationId: true,
        aiProvider: true,
        model: true,
      },
    });
    if (!agent) throw new NotFoundException('Agent not found');
    if (agent.aiProvider && agent.model) {
      return this.build(agent.organisationId, agent.aiProvider, agent.model);
    }
    return this.forOrganisation(agent.organisationId, agent.name);
  }

  /** The organisation's default provider and model. */
  async forOrganisation(
    organisationId: string,
    agentName?: string,
  ): Promise<ResolvedModel> {
    const settings = await this.prisma.organisationSettings.findUnique({
      where: { organisationId },
      select: { defaultAiProvider: true, defaultModel: true },
    });
    if (!settings?.defaultAiProvider || !settings.defaultModel) {
      throw new UnprocessableEntityException(
        `${agentName ?? 'This organisation'} has no AI model: choose a default model in Settings → Models${agentName ? ', or one for the agent' : ''}`,
      );
    }
    return this.build(
      organisationId,
      settings.defaultAiProvider,
      settings.defaultModel,
    );
  }

  private async build(
    organisationId: string,
    provider: AiProvider,
    modelId: string,
  ): Promise<ResolvedModel> {
    const apiKey = await this.settings.apiKeyFor(organisationId, provider);
    if (!apiKey) {
      throw new UnprocessableEntityException(
        `No ${PROVIDER_DEFINITIONS[provider].name} API key is set: add one in Settings → AI accounts`,
      );
    }
    return {
      model: languageModel(provider, apiKey, modelId),
      provider,
      modelId,
    };
  }

  /**
   * Up to two backup models for when the chosen one is unavailable: the
   * recommended model of its own provider (same key, other capacity), then of
   * the organisation's other connected providers. From the providers' model
   * lists (cached), leaving out models known to be gone; never by calling a
   * model, since every reply waits for this and backups are rarely used (a
   * backup that turns out gone heals like the chosen one: `modelGone`). A
   * provider whose models can't be listed is skipped; no backups is fine.
   */
  async fallbacksFor(
    organisationId: string,
    chosen: { provider: AiProvider; modelId: string },
  ): Promise<ResolvedModel[]> {
    const keys = await this.prisma.aiProviderKey.findMany({
      where: { organisationId },
      select: { provider: true },
    });
    const providers = [
      chosen.provider,
      ...keys.map((k) => k.provider).filter((p) => p !== chosen.provider),
    ].filter((p) => keys.some((k) => k.provider === p));

    const picks = await Promise.all(
      providers.map(async (provider): Promise<ResolvedModel | undefined> => {
        const apiKey = await this.settings.apiKeyFor(organisationId, provider);
        if (!apiKey) return undefined;
        const listed = await listProviderModels(provider, apiKey).catch(
          () => [],
        );
        const pick = rankModels(
          provider,
          listed.filter((m) => m.id !== chosen.modelId),
        )[0];
        return pick
          ? {
              model: languageModel(provider, apiKey, pick.id),
              provider,
              modelId: pick.id,
            }
          : undefined;
      }),
    );
    return picks
      .filter((pick): pick is ResolvedModel => pick !== undefined)
      .slice(0, MAX_FALLBACKS);
  }

  /**
   * The provider said it won't serve this model to the organisation's key
   * (retired, "no longer available to new users"). It's dropped from the
   * model list, and wherever it's set, replaced: the organisation's default
   * by a model that works, agents' own choice by the default.
   */
  async modelGone(
    organisationId: string,
    provider: AiProvider,
    modelId: string,
  ): Promise<{ defaultModel?: string; agentsReset: number }> {
    const apiKey = await this.settings.apiKeyFor(organisationId, provider);
    if (!apiKey) return { agentsReset: 0 };
    markModelUnavailable(provider, apiKey, modelId);
    const { count: agentsReset } = await this.prisma.agent.updateMany({
      where: { organisationId, aiProvider: provider, model: modelId },
      data: { aiProvider: null, model: null },
    });
    const settings = await this.prisma.organisationSettings.findUnique({
      where: { organisationId },
      select: { defaultAiProvider: true, defaultModel: true },
    });
    if (
      settings?.defaultAiProvider !== provider ||
      settings.defaultModel !== modelId
    ) {
      return { agentsReset };
    }
    const pick = await workingModel(provider, apiKey, (id) =>
      languageModel(provider, apiKey, id),
    );
    if (!pick) return { agentsReset };
    await this.prisma.organisationSettings.update({
      where: { organisationId },
      data: { defaultModel: pick.id },
    });
    return { defaultModel: pick.id, agentsReset };
  }
}
