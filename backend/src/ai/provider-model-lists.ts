import { createHash } from 'node:crypto';
import { AiProvider } from '../generated/prisma/enums.js';
import { PROVIDER_DEFINITIONS, type ProviderApi } from './ai-providers.js';

export interface ProviderModel {
  /** The id calls use, e.g. `claude-opus-5-5` or `gemini-2.5-pro`. */
  id: string;
  /** The provider's display name when it has one, else the id. */
  name: string;
}

/** Why a provider couldn't list its models. `reason` tells a bad key from a provider problem. */
export class ProviderModelsError extends Error {
  constructor(
    readonly reason: 'rejected' | 'unavailable',
    message: string,
  ) {
    super(message);
  }
}

const CACHE_TTL_MS = 10 * 60_000;
const TIMEOUT_MS = 10_000;
const cache = new Map<string, { models: ProviderModel[]; expires: number }>();

/**
 * Models a provider lists but won't serve this key (retired, "no longer
 * available to new users"), learned from trying them: left out of the list
 * for a day. By key hash and model id.
 */
const UNAVAILABLE_TTL_MS = 24 * 60 * 60_000;
const unavailable = new Map<string, number>();
const keyHash = (provider: AiProvider, apiKey: string) =>
  `${provider}:${createHash('sha256').update(apiKey).digest('hex')}`;

/** This key can't use this model: hide it from the list (and from picks) for a day. */
export function markModelUnavailable(
  provider: AiProvider,
  apiKey: string,
  modelId: string,
): void {
  unavailable.set(
    `${keyHash(provider, apiKey)}:${modelId}`,
    Date.now() + UNAVAILABLE_TTL_MS,
  );
}

function isUnavailable(prefix: string, modelId: string): boolean {
  const until = unavailable.get(`${prefix}:${modelId}`);
  if (until === undefined) return false;
  if (until > Date.now()) return true;
  unavailable.delete(`${prefix}:${modelId}`);
  return false;
}

/**
 * The models a provider offers this API key, asked of the provider (so it
 * also proves the key works). Cached for 10 minutes per key, by a hash of
 * it, so raw keys aren't held in memory; a new key is a new list.
 */
export async function listProviderModels(
  provider: AiProvider,
  apiKey: string,
): Promise<ProviderModel[]> {
  const cacheKey = keyHash(provider, apiKey);
  const hit = cache.get(cacheKey);
  const models =
    hit && hit.expires > Date.now()
      ? hit.models
      : await fetchModels(provider, apiKey);
  if (models !== hit?.models) {
    cache.set(cacheKey, { models, expires: Date.now() + CACHE_TTL_MS });
  }
  return models.filter((m) => !isUnavailable(cacheKey, m.id));
}

/** For tests. */
export function clearProviderModelsCache(): void {
  cache.clear();
  unavailable.clear();
}

const REJECTED = 'The provider rejected this API key. Check it and try again.';

/** GETs a provider's JSON, turning failures into short, user-facing errors. */
async function getJson<T>(url: string, headers: Record<string, string>) {
  let res: Response;
  try {
    res = await fetch(url, {
      headers,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new ProviderModelsError(
      'unavailable',
      "Couldn't reach the provider. Try again in a moment.",
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new ProviderModelsError('rejected', REJECTED);
  }
  // Google answers 400 "API key not valid".
  if (res.status === 400 && /api key/i.test(await res.text())) {
    throw new ProviderModelsError('rejected', REJECTED);
  }
  if (!res.ok) {
    throw new ProviderModelsError(
      'unavailable',
      `The provider couldn't list its models (HTTP ${res.status}). Try again in a moment.`,
    );
  }
  return (await res.json()) as T;
}

/**
 * Model ids that aren't chat models, whoever lists them (embeddings, audio,
 * images, guards, voice: OpenAI's `gpt-live-*`, Google's `gemini-live-*`…).
 */
const NOT_CHAT =
  /(embed|rerank|tts|whisper|dall-e|image|imagine|video|audio|realtime|transcribe|moderation|guard|ocr|search|instruct|babbage|davinci|playai|(?:^|[-_.])live(?:[-_.]|$))/i;

/** One model as OpenAI-style APIs list it; providers add their own fields. */
interface ListedModel {
  id: string;
  created?: number;
  /** OpenRouter. */
  name?: string;
  /** Together. */
  display_name?: string;
  type?: string;
  /** Mistral. */
  capabilities?: { completion_chat?: boolean };
  /** OpenRouter. */
  architecture?: { output_modalities?: string[] };
}

/**
 * `GET {baseURL}/models` with a bearer key: OpenAI and the providers that
 * copy its API. Keeps chat models only, newest first when dates are given.
 */
async function openAiStyleModels(
  apiKey: string,
  api: Extract<ProviderApi, { baseURL: string }>,
): Promise<ProviderModel[]> {
  const auth = { authorization: `Bearer ${apiKey}` };
  // Some lists are public, so they don't prove the key works: check it first.
  if (api.keyCheckUrl) await getJson(api.keyCheckUrl, auth);
  const body = await getJson<{ data?: ListedModel[] } | ListedModel[]>(
    `${api.baseURL}/models`,
    auth,
  );
  const listed = Array.isArray(body) ? body : (body.data ?? []);
  return listed
    .filter(
      (m) =>
        !NOT_CHAT.test(m.id) &&
        (!api.include || api.include.test(m.id)) &&
        (m.type === undefined || m.type === 'chat') &&
        m.capabilities?.completion_chat !== false &&
        (m.architecture?.output_modalities?.includes('text') ?? true),
    )
    .sort((a, b) => (b.created ?? 0) - (a.created ?? 0))
    .map((m) => ({ id: m.id, name: m.name || m.display_name || m.id }));
}

/** The models a provider lists for a key, by how its API works. */
function fetchModels(
  provider: AiProvider,
  apiKey: string,
): Promise<ProviderModel[]> {
  const api = PROVIDER_DEFINITIONS[provider].api;
  switch (api.kind) {
    case 'anthropic':
      return anthropicModels(apiKey);
    case 'google':
      return googleModels(apiKey);
    case 'openai':
    case 'openai-compatible':
      return openAiStyleModels(apiKey, api);
  }
}

// https://docs.anthropic.com/en/api/models-list (newest first)
async function anthropicModels(apiKey: string): Promise<ProviderModel[]> {
  const body = await getJson<{
    data: { id: string; display_name?: string }[];
  }>('https://api.anthropic.com/v1/models?limit=1000', {
    'x-api-key': apiKey,
    'anthropic-version': '2023-06-01',
  });
  return body.data.map((m) => ({ id: m.id, name: m.display_name || m.id }));
}

// https://ai.google.dev/api/models#method:-models.list
async function googleModels(apiKey: string): Promise<ProviderModel[]> {
  const models: ProviderModel[] = [];
  let pageToken: string | undefined;
  do {
    const url = new URL(
      'https://generativelanguage.googleapis.com/v1beta/models',
    );
    url.searchParams.set('pageSize', '1000');
    if (pageToken) url.searchParams.set('pageToken', pageToken);
    const body = await getJson<{
      models?: {
        name: string;
        displayName?: string;
        supportedGenerationMethods?: string[];
      }[];
      nextPageToken?: string;
    }>(url.toString(), { 'x-goog-api-key': apiKey });
    for (const m of body.models ?? []) {
      const id = m.name.replace(/^models\//, '');
      if (
        id.startsWith('gemini') &&
        m.supportedGenerationMethods?.includes('generateContent') &&
        !NOT_CHAT.test(id)
      ) {
        models.push({ id, name: m.displayName || id });
      }
    }
    pageToken = body.nextPageToken;
  } while (pageToken);
  return models;
}

/** Ids that aren't a good everyday default: previews, experiments, small variants. */
const NOT_DEFAULT =
  /-(preview|exp|experimental|latest|lite|nano|mini|thinking)(?=-|$)|-\d{3,}$/;

/** "gemini-2.5-pro" → [2, 5]: the version numbers in an id, for sorting. */
const versionOf = (id: string) =>
  (id.match(/\d+(?:\.\d+)*/)?.[0] ?? '0').split('.').map(Number);

/** Newer version first ("gemini-3" before "gemini-2.5"); undated before dated ("-05-20"). */
const newerFirst = (a: ProviderModel, b: ProviderModel) => {
  const [va, vb] = [versionOf(a.id), versionOf(b.id)];
  for (let i = 0; i < Math.max(va.length, vb.length); i++) {
    const d = (vb[i] ?? 0) - (va[i] ?? 0);
    if (d !== 0) return d;
  }
  return a.id.length - b.id.length;
};

/** Google's default: "Gemini Flash-Lite Latest", which Google keeps on its current Flash-Lite. */
export const GOOGLE_DEFAULT = 'gemini-flash-lite-latest';

/**
 * A provider's models, best everyday default first: stable ones before
 * previews and small variants. For Google, `gemini-flash-lite-latest`
 * first (fast and cheap, with the most room on free keys), then Flash: the
 * newest Flash preview (usually well ahead of the stable one), then
 * `gemini-flash-latest` (Google keeps it on its current Flash), then Flash
 * by version, then the rest by version. Pro hits limits sooner. A model
 * Google retires falls back down this list (`modelGone`).
 */
export function rankModels(
  provider: AiProvider,
  models: ProviderModel[],
): ProviderModel[] {
  const stable = models.filter((m) => !NOT_DEFAULT.test(m.id));
  const rest = models.filter((m) => NOT_DEFAULT.test(m.id));
  if (provider !== AiProvider.GOOGLE) return [...stable, ...rest];
  const previews = rest
    .filter((m) => /-flash-preview(?=-|$)/.test(m.id))
    .sort(newerFirst);
  const lite = models.filter((m) => m.id === GOOGLE_DEFAULT);
  const latest = models.filter((m) => m.id === 'gemini-flash-latest');
  const isFlash = (id: string) => /-flash(?=-|$)/.test(id);
  const byVersion = [...stable].sort((a, b) => {
    const flash = Number(isFlash(b.id)) - Number(isFlash(a.id));
    if (flash !== 0) return flash;
    return (
      newerFirst(a, b) ||
      Number(b.id.includes('pro')) - Number(a.id.includes('pro'))
    );
  });
  const first = [...lite, ...previews, ...latest];
  return [...first, ...byVersion, ...rest.filter((m) => !first.includes(m))];
}

/** The first of `rankModels`: what to suggest before anything has been tried. */
export function pickDefaultModel(
  provider: AiProvider,
  models: ProviderModel[],
): ProviderModel | undefined {
  return rankModels(provider, models)[0];
}
