import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { AI_PROVIDERS, assertProviderModelPair } from '../ai/ai-providers.js';
import {
  listProviderModels,
  pickDefaultModel,
  type ProviderModel,
} from '../ai/provider-model-lists.js';
import { languageModel } from '../ai/language-model.js';
import { workingModel } from '../ai/working-model.js';
import { SecretsService } from '../common/secrets/secrets.service.js';
import type { AiProvider } from '../generated/prisma/enums.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import type { UpdateSettingsDto } from './dto/update-settings.dto.js';

/**
 * An organisation's app settings: its default AI provider and model, and an
 * API key per provider. Members may read them (keys only as a hint); only
 * ADMINs may change them.
 */
@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly secrets: SecretsService,
  ) {}

  async get(user: PublicUser, organisationId: string) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    return this.view(organisationId);
  }

  async update(
    user: PublicUser,
    organisationId: string,
    data: UpdateSettingsDto,
  ) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageSettings',
      user,
      organisationId,
    );
    assertProviderModelPair(data.defaultAiProvider, data.defaultModel, {
      provider: 'defaultAiProvider',
      model: 'defaultModel',
    });
    const changes = {
      defaultAiProvider: data.defaultAiProvider,
      defaultModel: data.defaultModel,
    };
    await this.prisma.organisationSettings.upsert({
      where: { organisationId },
      create: { organisationId, ...changes },
      update: changes,
    });
    return this.view(organisationId);
  }

  /**
   * Adds or replaces the organisation's key for a provider. The key is tried
   * first (by listing the provider's models), so a key that doesn't work is
   * never saved: 422 with the provider's reason. If the organisation has no
   * working default model yet (none chosen, or its provider has no key), one
   * of this provider's models becomes the default, so every agent on the
   * default can run straight away.
   */
  async setProviderKey(
    user: PublicUser,
    organisationId: string,
    provider: AiProvider,
    apiKey: string,
  ) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageSettings',
      user,
      organisationId,
    );
    const models = await listProviderModels(provider, apiKey).catch(
      (error: unknown) => {
        throw new UnprocessableEntityException(
          error instanceof Error ? error.message : "Couldn't check this key",
        );
      },
    );
    const data = {
      encryptedKey: this.secrets.encrypt(apiKey),
      keyHint: apiKey.slice(-4),
      updatedById: user.id,
    };
    await this.prisma.aiProviderKey.upsert({
      where: { organisationId_provider: { organisationId, provider } },
      create: { organisationId, provider, ...data },
      update: data,
    });
    await this.defaultToIfUnset(organisationId, provider, apiKey, models);
    return this.view(organisationId);
  }

  private async defaultToIfUnset(
    organisationId: string,
    provider: AiProvider,
    apiKey: string,
    models: ProviderModel[],
  ) {
    const settings = await this.prisma.organisationSettings.findUnique({
      where: { organisationId },
      select: { defaultAiProvider: true, defaultModel: true },
    });
    const current = settings?.defaultAiProvider;
    const works =
      !!current &&
      !!settings?.defaultModel &&
      (current === provider ||
        (await this.prisma.aiProviderKey.count({
          where: { organisationId, provider: current },
        })) > 0);
    if (works) return;
    // A model that answers this key: Google lists models it no longer
    // serves to new keys, so the newest listed isn't always usable.
    const pick =
      (await workingModel(
        provider,
        apiKey,
        (id) => languageModel(provider, apiKey, id),
        { models },
      )) ?? pickDefaultModel(provider, models);
    if (!pick) return;
    const changes = { defaultAiProvider: provider, defaultModel: pick.id };
    await this.prisma.organisationSettings.upsert({
      where: { organisationId },
      create: { organisationId, ...changes },
      update: changes,
    });
  }

  async removeProviderKey(
    user: PublicUser,
    organisationId: string,
    provider: AiProvider,
  ) {
    await this.authorization.authorize(
      OrganisationPolicy,
      'manageSettings',
      user,
      organisationId,
    );
    const { count } = await this.prisma.aiProviderKey.deleteMany({
      where: { organisationId, provider },
    });
    if (count === 0)
      throw new NotFoundException('No API key is set for that provider');
  }

  /**
   * The decrypted API key for a provider, for the code that calls it (agent
   * runs). Never return this from an endpoint.
   */
  async apiKeyFor(
    organisationId: string,
    provider: AiProvider,
  ): Promise<string | null> {
    const row = await this.prisma.aiProviderKey.findUnique({
      where: { organisationId_provider: { organisationId, provider } },
      select: { encryptedKey: true },
    });
    return row ? this.secrets.decrypt(row.encryptedKey) : null;
  }

  private async view(organisationId: string) {
    const [settings, keys, agents] = await Promise.all([
      this.prisma.organisationSettings.findUnique({
        where: { organisationId },
      }),
      this.prisma.aiProviderKey.findMany({
        where: { organisationId },
        select: { provider: true, keyHint: true, updatedAt: true },
      }),
      this.prisma.agent.findMany({
        where: { organisationId },
        select: {
          id: true,
          name: true,
          role: true,
          avatar: true,
          aiProvider: true,
          model: true,
        },
        orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      }),
    ]);
    const defaultAiProvider = settings?.defaultAiProvider ?? null;
    const defaultModel = settings?.defaultModel ?? null;
    const configured = new Set(keys.map((k) => k.provider));
    return {
      defaultAiProvider,
      defaultModel,
      providers: AI_PROVIDERS.map(({ provider, name }) => {
        const key = keys.find((k) => k.provider === provider);
        return {
          provider,
          name,
          keyConfigured: !!key,
          keyHint: key ? `…${key.keyHint}` : null,
          keyUpdatedAt: key?.updatedAt ?? null,
        };
      }),
      /** Each agent's model: its own, or the default. `ready` = a model is chosen and its provider has a key. */
      agents: agents.map((agent) => {
        const usesDefault = agent.aiProvider === null;
        const aiProvider = agent.aiProvider ?? defaultAiProvider;
        const model = agent.model ?? defaultModel;
        return {
          ...agent,
          usesDefault,
          effectiveAiProvider: aiProvider,
          effectiveModel: model,
          ready: !!aiProvider && !!model && configured.has(aiProvider),
        };
      }),
    };
  }
}
