import { APICallError } from 'ai';
import { MockLanguageModelV4 } from 'ai/test';
import { AiProvider } from '../generated/prisma/enums.js';
import {
  clearProviderModelsCache,
  listProviderModels,
} from './provider-model-lists.js';
import {
  clearWorkingModels,
  isModelGone,
  modelOfError,
  workingModel,
} from './working-model.js';

const KEY = 'test-key';

const apiError = (status: number, message: string, model: string) =>
  new APICallError({
    message,
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
    requestBodyValues: {},
    statusCode: status,
  });

const RETIRED = (model: string) =>
  apiError(
    400,
    `This model models/${model} is no longer available to new users.`,
    model,
  );

/** A model that answers, or fails with `error`. */
const model = (id: string, error?: Error) =>
  new MockLanguageModelV4({
    modelId: id,
    doGenerate: () =>
      error
        ? Promise.reject(error)
        : Promise.resolve({
            content: [{ type: 'text', text: 'OK' }],
            finishReason: { unified: 'stop', raw: 'STOP' },
            usage: {
              inputTokens: {
                total: 1,
                noCache: 1,
                cacheRead: 0,
                cacheWrite: 0,
              },
              outputTokens: { total: 1, text: 1, reasoning: 0 },
            },
            warnings: [],
          }),
  });

describe('workingModel', () => {
  beforeEach(() => {
    clearProviderModelsCache();
    clearWorkingModels();
    // Google's list, as listProviderModels reads it.
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json({
        models: ['gemini-4-argon', 'gemini-3.5-flash', 'gemini-3.5-pro'].map(
          (id) => ({
            name: `models/${id}`,
            supportedGenerationMethods: ['generateContent'],
          }),
        ),
      }),
    );
  });
  afterEach(() => vi.restoreAllMocks());

  it('skips a model the provider lists but no longer serves, and hides it', async () => {
    const tried: string[] = [];
    const pick = await workingModel(AiProvider.GOOGLE, KEY, (id) => {
      tried.push(id);
      return id === 'gemini-3.5-flash' ? model(id, RETIRED(id)) : model(id);
    });
    expect(tried[0]).toBe('gemini-3.5-flash');
    expect(pick?.id).not.toBe('gemini-3.5-flash');
    // Gone from the list for this key.
    const listed = await listProviderModels(AiProvider.GOOGLE, KEY);
    expect(listed.map((m) => m.id)).not.toContain('gemini-3.5-flash');
    expect(listed.map((m) => m.id)).toContain('gemini-3.5-pro');
  });

  it('passes over a busy model without hiding it, and leaves out the one to back up', async () => {
    // Ranked after Flash: argon (version 4), then 3.5 Pro.
    const pick = await workingModel(
      AiProvider.GOOGLE,
      KEY,
      (id) =>
        id === 'gemini-4-argon'
          ? model(id, apiError(429, 'Resource exhausted', id))
          : model(id),
      { except: 'gemini-3.5-flash' },
    );
    expect(pick?.id).toBe('gemini-3.5-pro');
    const listed = await listProviderModels(AiProvider.GOOGLE, KEY);
    expect(listed.map((m) => m.id)).toContain('gemini-4-argon');
  });

  it('answers nothing when no model works', async () => {
    expect(
      await workingModel(AiProvider.GOOGLE, KEY, (id) =>
        model(id, RETIRED(id)),
      ),
    ).toBeUndefined();
  });
});

describe('isModelGone', () => {
  it('tells a retired model from a busy one, and names it', () => {
    const retired = RETIRED('gemini-4-argon');
    expect(isModelGone(retired)).toBe(true);
    expect(modelOfError(retired)).toBe('gemini-4-argon');
    expect(isModelGone(apiError(429, 'Resource exhausted', 'x'))).toBe(false);
    expect(isModelGone(apiError(400, 'Invalid JSON payload', 'x'))).toBe(false);
    expect(isModelGone(new Error('network'))).toBe(false);
  });
});
