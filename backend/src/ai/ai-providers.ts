import { BadRequestException } from '@nestjs/common';
import { AiProvider } from '../generated/prisma/enums.js';

/** Model ids as the provider's API names them, e.g. `claude-opus-5-5`. */
export const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
export const MODEL_ID_MESSAGE =
  'model must be a model id like "claude-opus-5-5" (letters, digits, . _ : / -)';

/** What the app shows about a provider (GET /ai/providers). */
export interface AiProviderInfo {
  provider: AiProvider;
  name: string;
  /** One line for lists, e.g. "Claude models". */
  description: string;
  /** Where the organisation gets its API key. */
  apiKeysUrl: string;
}

/**
 * How the backend talks to a provider. Most speak OpenAI's API, so adding
 * one is usually an `openai-compatible` entry with its base URL.
 */
export type ProviderApi =
  | { kind: 'anthropic' }
  | { kind: 'google' }
  | {
      kind: 'openai' | 'openai-compatible';
      /** Where `GET /models` and chat completions live. */
      baseURL: string;
      /** Keep only these model ids (on top of dropping non-chat ones). */
      include?: RegExp;
      /** For providers whose model list is public: an endpoint that checks the key. */
      keyCheckUrl?: string;
    };

export interface ProviderDefinition extends Omit<AiProviderInfo, 'provider'> {
  api: ProviderApi;
}

/**
 * Every provider an organisation can connect, in display order. Their models
 * aren't listed here: each one is asked with the organisation's own key
 * (provider-model-lists.ts), so pickers show what that key can use today.
 * To add a provider: a value in the AiProvider enum (schema.prisma) and an
 * entry here; the Record type makes sure none is forgotten.
 */
export const PROVIDER_DEFINITIONS: Record<AiProvider, ProviderDefinition> = {
  [AiProvider.ANTHROPIC]: {
    name: 'Anthropic (Claude)',
    description: 'Claude models',
    apiKeysUrl: 'https://console.anthropic.com/settings/keys',
    api: { kind: 'anthropic' },
  },
  [AiProvider.OPENAI]: {
    name: 'OpenAI',
    description: 'GPT and o-series models',
    apiKeysUrl: 'https://platform.openai.com/api-keys',
    api: {
      kind: 'openai',
      baseURL: 'https://api.openai.com/v1',
      include: /^(gpt-|chatgpt-|o\d)/,
    },
  },
  [AiProvider.GOOGLE]: {
    name: 'Google (Gemini)',
    description: 'Gemini models',
    apiKeysUrl: 'https://aistudio.google.com/apikey',
    api: { kind: 'google' },
  },
  [AiProvider.MISTRAL]: {
    name: 'Mistral',
    description: 'Mistral, Magistral and Codestral models',
    apiKeysUrl: 'https://console.mistral.ai/api-keys',
    api: { kind: 'openai-compatible', baseURL: 'https://api.mistral.ai/v1' },
  },
  [AiProvider.XAI]: {
    name: 'xAI (Grok)',
    description: 'Grok models',
    apiKeysUrl: 'https://console.x.ai',
    api: { kind: 'openai-compatible', baseURL: 'https://api.x.ai/v1' },
  },
  [AiProvider.DEEPSEEK]: {
    name: 'DeepSeek',
    description: 'DeepSeek chat and reasoning models',
    apiKeysUrl: 'https://platform.deepseek.com/api_keys',
    api: { kind: 'openai-compatible', baseURL: 'https://api.deepseek.com' },
  },
  [AiProvider.GROQ]: {
    name: 'Groq',
    description: 'Open models on very fast inference',
    apiKeysUrl: 'https://console.groq.com/keys',
    api: {
      kind: 'openai-compatible',
      baseURL: 'https://api.groq.com/openai/v1',
    },
  },
  [AiProvider.OPENROUTER]: {
    name: 'OpenRouter',
    description: 'Hundreds of models from many labs, one key',
    apiKeysUrl: 'https://openrouter.ai/settings/keys',
    api: {
      kind: 'openai-compatible',
      baseURL: 'https://openrouter.ai/api/v1',
      keyCheckUrl: 'https://openrouter.ai/api/v1/key',
    },
  },
  [AiProvider.TOGETHER]: {
    name: 'Together AI',
    description: 'Open models: Llama, Qwen, DeepSeek and more',
    apiKeysUrl: 'https://api.together.ai/settings/api-keys',
    api: { kind: 'openai-compatible', baseURL: 'https://api.together.xyz/v1' },
  },
  [AiProvider.CEREBRAS]: {
    name: 'Cerebras',
    description: 'Open models at very high speed',
    apiKeysUrl: 'https://cloud.cerebras.ai',
    api: { kind: 'openai-compatible', baseURL: 'https://api.cerebras.ai/v1' },
  },
};

/** The providers, in display order, as the app shows them. */
export const AI_PROVIDERS: readonly AiProviderInfo[] = (
  Object.keys(PROVIDER_DEFINITIONS) as AiProvider[]
).map((provider) => {
  const { name, description, apiKeysUrl } = PROVIDER_DEFINITIONS[provider];
  return { provider, name, description, apiKeysUrl };
});

/**
 * Provider and model are set together: both values, both null (clear), or
 * both left out. Anything else is a 400.
 */
export function assertProviderModelPair(
  provider: AiProvider | null | undefined,
  model: string | null | undefined,
  names: { provider: string; model: string },
): void {
  const state = (v: unknown) =>
    v === undefined ? 'absent' : v === null ? 'null' : 'set';
  if (state(provider) !== state(model)) {
    throw new BadRequestException(
      `${names.provider} and ${names.model} must be set together (both values, or both null to clear)`,
    );
  }
}
