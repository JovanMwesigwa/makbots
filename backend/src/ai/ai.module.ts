import { Logger, Module } from '@nestjs/common';
import { AiModule as NestAiModule } from '@nestjs/ai';
import { SettingsModule } from '../settings/settings.module.js';
import { AgentModels } from './agent-models.service.js';
import { AiController } from './ai.controller.js';
import { ProviderModelsController } from './provider-models.controller.js';
import { ProviderModels } from './provider-models.service.js';
import { unconfiguredModel } from './unconfigured-model.js';

const usageLogger = new Logger('AiUsage');

/**
 * AI for agents, on `@nestjs/ai` (https://docs.nestjs.com/ai/overview).
 * Inject `AiService` (global) to call a model, and `AgentModels` to get the
 * model an agent runs on, built with its organisation's own API key.
 */
@Module({
  imports: [
    NestAiModule.forRoot({
      isGlobal: true,
      // No app-wide key: calls pass an organisation's model (AgentModels).
      models: { default: unconfiguredModel },
      defaults: {
        timeout: '120s', // per attempt; agents write long answers
        retry: { attempts: 3 }, // 408/409/429/5xx, network failures, timeouts
        maxSteps: 10, // model calls per call while tools are being used
      },
      onUsage: (event) =>
        usageLogger.debug(
          `${event.label ?? 'call'}: ${event.usage.inputTokens ?? 0} in / ${event.usage.outputTokens ?? 0} out tokens in ${event.durationMs}ms`,
        ),
    }),
    SettingsModule,
  ],
  controllers: [AiController, ProviderModelsController],
  providers: [AgentModels, ProviderModels],
  exports: [AgentModels, ProviderModels],
})
export class AiModule {}
