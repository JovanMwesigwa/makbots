import { createHash } from 'node:crypto';
import { APICallError, generateText, type LanguageModel } from 'ai';
import type { AiProvider } from '../generated/prisma/enums.js';
import {
  listProviderModels,
  markModelUnavailable,
  rankModels,
  type ProviderModel,
} from './provider-model-lists.js';

/** Candidates tried before giving up on finding a working model. */
const MAX_TRIES = 5;
const PROBE_TIMEOUT_MS = 20_000;
/** A model that answered is trusted for a few hours before it's asked again. */
const WORKS_TTL_MS = 6 * 60 * 60_000;
/** A busy one isn't asked again for a few minutes (replies don't wait on it). */
const BUSY_TTL_MS = 5 * 60_000;
const works = new Map<string, number>();
const busy = new Map<string, number>();

/**
 * The provider won't serve this model to this key at all (retired, "no
 * longer available to new users", unknown id), as opposed to being busy for
 * a moment: a 400 or 404 that names the model.
 */
export function isModelGone(error: unknown): boolean {
  if (!APICallError.isInstance(error)) return false;
  if (error.statusCode !== 400 && error.statusCode !== 404) return false;
  return /no longer available|not found|is not supported|deprecated|retired|does not exist|unknown model|invalid model/i.test(
    `${error.message} ${error.responseBody ?? ''}`,
  );
}

/** The model a failed call was for, from its URL (Google's) or its request body. */
export function modelOfError(error: unknown): string | undefined {
  if (!APICallError.isInstance(error)) return undefined;
  const fromUrl = /\/models\/([^/:?]+)/.exec(error.url)?.[1];
  if (fromUrl) return decodeURIComponent(fromUrl);
  const body = error.requestBodyValues as { model?: unknown } | undefined;
  return typeof body?.model === 'string' ? body.model : undefined;
}

/**
 * Whether this key can use this model right now, by asking it for a word.
 * A model the provider won't serve is remembered (and left out of its list);
 * a busy one just isn't picked this time.
 */
export async function modelWorks(
  provider: AiProvider,
  apiKey: string,
  modelId: string,
  model: LanguageModel,
): Promise<boolean> {
  const key = `${provider}:${modelId}:${createHash('sha256').update(apiKey).digest('hex')}`;
  if ((works.get(key) ?? 0) > Date.now()) return true;
  if ((busy.get(key) ?? 0) > Date.now()) return false;
  try {
    await generateText({
      model,
      prompt: 'Reply with the word OK.',
      maxOutputTokens: 16,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    works.set(key, Date.now() + WORKS_TTL_MS);
    return true;
  } catch (error) {
    if (isModelGone(error)) markModelUnavailable(provider, apiKey, modelId);
    else busy.set(key, Date.now() + BUSY_TTL_MS);
    return false;
  }
}

/**
 * The best model this key can actually use: the provider's list in order of
 * `rankModels`, each tried until one answers. Undefined when none of the
 * first few does (a bad key, the provider down).
 */
export async function workingModel(
  provider: AiProvider,
  apiKey: string,
  build: (modelId: string) => LanguageModel,
  options: { models?: ProviderModel[]; except?: string } = {},
): Promise<ProviderModel | undefined> {
  const listed =
    options.models ??
    (await listProviderModels(provider, apiKey).catch(() => []));
  const ranked = rankModels(
    provider,
    listed.filter((m) => m.id !== options.except),
  );
  for (const candidate of ranked.slice(0, MAX_TRIES)) {
    if (await modelWorks(provider, apiKey, candidate.id, build(candidate.id))) {
      return candidate;
    }
  }
  return undefined;
}

/** For tests. */
export function clearWorkingModels(): void {
  works.clear();
  busy.clear();
}
