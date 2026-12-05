import { Injectable, Logger } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import type { AiProvider } from '../generated/prisma/enums.js';
import { OrganisationPolicy } from '../organisations/organisation.policy.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { PublicUser } from '../users/users.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AI_PROVIDERS } from './ai-providers.js';
import {
  listProviderModels,
  type ProviderModel,
} from './provider-model-lists.js';

export interface ProviderModelList {
  provider: AiProvider;
  name: string;
  /** Newest first, as far as the provider says. */
  models: ProviderModel[];
  /** Why the list is empty: the key was rejected, the provider was down… */
  error: string | null;
}

/**
 * The models each connected provider offers, asked of the provider with the
 * organisation's own key, so the pickers show what that key can use today.
 */
@Injectable()
export class ProviderModels {
  private readonly logger = new Logger(ProviderModels.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    private readonly settings: SettingsService,
  ) {}

  /** One list per provider the organisation has a key for. Members may read it. */
  async list(
    user: PublicUser,
    organisationId: string,
  ): Promise<ProviderModelList[]> {
    await this.authorization.authorize(
      OrganisationPolicy,
      'view',
      user,
      organisationId,
    );
    const keys = await this.prisma.aiProviderKey.findMany({
      where: { organisationId },
      select: { provider: true },
    });
    const connected = new Set(keys.map((k) => k.provider));
    return Promise.all(
      AI_PROVIDERS.filter((p) => connected.has(p.provider)).map(
        async ({ provider, name }) => {
          const apiKey = await this.settings.apiKeyFor(
            organisationId,
            provider,
          );
          if (!apiKey) return { provider, name, models: [], error: null };
          try {
            const models = await listProviderModels(provider, apiKey);
            return { provider, name, models, error: null };
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            this.logger.warn(`${provider} model list failed: ${message}`);
            return { provider, name, models: [], error: message };
          }
        },
      ),
    );
  }
}
