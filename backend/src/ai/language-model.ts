import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAI } from '@ai-sdk/openai';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import type { AiProvider } from '../generated/prisma/enums.js';
import { PROVIDER_DEFINITIONS } from './ai-providers.js';

/** Builds a provider's model from an organisation's API key, by how its API works. */
export function languageModel(
  provider: AiProvider,
  apiKey: string,
  modelId: string,
): LanguageModel {
  const api = PROVIDER_DEFINITIONS[provider].api;
  switch (api.kind) {
    case 'anthropic':
      return createAnthropic({ apiKey })(modelId);
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(modelId);
    case 'openai':
      return createOpenAI({ apiKey, baseURL: api.baseURL })(modelId);
    case 'openai-compatible':
      return createOpenAICompatible({
        name: provider.toLowerCase(),
        baseURL: api.baseURL,
        apiKey,
      })(modelId);
  }
}
