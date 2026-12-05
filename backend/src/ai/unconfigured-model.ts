import { AiConfigurationError } from '@nestjs/ai';
import type { LanguageModel } from 'ai';

const MESSAGE =
  "makbots has no app-wide model: every call runs on an organisation's own model and API key. " +
  'Pass `model: await agentModels.forAgent(...)` (or forOrganisation) to the call.';

/**
 * `@nestjs/ai` needs at least one named model, and calls that name none use
 * `default`. We have no app-wide provider key (each organisation brings its
 * own), so `default` is this stand-in: it refuses every call, before anything
 * is sent, instead of silently running on someone's key.
 */
export const unconfiguredModel: LanguageModel = {
  specificationVersion: 'v4',
  provider: 'makbots',
  modelId: 'unconfigured',
  supportedUrls: {},
  doGenerate() {
    return Promise.reject(new AiConfigurationError(MESSAGE));
  },
  doStream() {
    return Promise.reject(new AiConfigurationError(MESSAGE));
  },
};
