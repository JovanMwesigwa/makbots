import { AiProvider } from '../generated/prisma/enums.js';
import {
  clearProviderModelsCache,
  listProviderModels,
} from './provider-model-lists.js';

const json = (body: unknown, status = 200) => Response.json(body, { status });

describe('listProviderModels for OpenAI-style providers', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    fetchMock.mockReset();
    clearProviderModelsCache();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => vi.unstubAllGlobals());

  it('asks {baseURL}/models with a bearer key and keeps chat models', async () => {
    fetchMock.mockResolvedValue(
      json({
        data: [
          {
            id: 'mistral-large-latest',
            capabilities: { completion_chat: true },
          },
          { id: 'mistral-embed', capabilities: { completion_chat: false } },
          { id: 'mistral-ocr-latest' },
        ],
      }),
    );

    const models = await listProviderModels(AiProvider.MISTRAL, 'k-mistral');

    expect(models.map((m) => m.id)).toEqual(['mistral-large-latest']);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.mistral.ai/v1/models');
    expect(init?.headers).toMatchObject({ authorization: 'Bearer k-mistral' });
  });

  it("leaves out voice models that can't chat (gpt-live)", async () => {
    fetchMock.mockResolvedValue(
      json({
        data: [
          { id: 'gpt-live-1.2', created: 300 },
          { id: 'gpt-5.5', created: 200 },
          { id: 'gpt-realtime-2', created: 100 },
        ],
      }),
    );

    const models = await listProviderModels(AiProvider.OPENAI, 'k-openai');

    expect(models.map((m) => m.id)).toEqual(['gpt-5.5']);
  });

  it('reads lists that are a bare array, with display names (Together)', async () => {
    fetchMock.mockResolvedValue(
      json([
        { id: 'meta-llama/Llama-4', display_name: 'Llama 4', type: 'chat' },
        { id: 'BAAI/bge-large', type: 'embedding' },
      ]),
    );

    const models = await listProviderModels(AiProvider.TOGETHER, 'k');

    expect(models).toEqual([{ id: 'meta-llama/Llama-4', name: 'Llama 4' }]);
  });

  it('checks the key first where the model list is public (OpenRouter)', async () => {
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        (url as string).endsWith('/key')
          ? json({ error: { message: 'No auth credentials found' } }, 401)
          : json({ data: [{ id: 'anthropic/claude-opus-5.5' }] }),
      ),
    );

    await expect(
      listProviderModels(AiProvider.OPENROUTER, 'bad-key'),
    ).rejects.toMatchObject({ reason: 'rejected' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
