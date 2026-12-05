import { Test } from '@nestjs/testing';
import { AuthorizationService } from '@nestjs/authorization';
import { AiProvider } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { PublicUser } from '../users/users.service.js';
import { clearProviderModelsCache } from './provider-model-lists.js';
import { ProviderModels } from './provider-models.service.js';

const user = { id: 'user-1' } as PublicUser;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

describe('ProviderModels', () => {
  const prisma = { aiProviderKey: { findMany: vi.fn() } };
  const settings = { apiKeyFor: vi.fn() };
  const authorization = { authorize: vi.fn() };
  const fetchMock = vi.fn<typeof fetch>();
  let service: ProviderModels;

  beforeEach(async () => {
    vi.resetAllMocks();
    clearProviderModelsCache();
    vi.stubGlobal('fetch', fetchMock);
    settings.apiKeyFor.mockImplementation(
      (_org: string, provider: AiProvider) => `key-${provider}`,
    );
    const moduleRef = await Test.createTestingModule({
      providers: [
        ProviderModels,
        { provide: PrismaService, useValue: prisma },
        { provide: SettingsService, useValue: settings },
        { provide: AuthorizationService, useValue: authorization },
      ],
    }).compile();
    service = moduleRef.get(ProviderModels);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('lists only connected providers, asked with their own keys', async () => {
    prisma.aiProviderKey.findMany.mockResolvedValue([
      { provider: AiProvider.GOOGLE },
    ]);
    fetchMock.mockResolvedValue(
      json({
        models: [
          {
            name: 'models/gemini-2.5-pro',
            displayName: 'Gemini 2.5 Pro',
            supportedGenerationMethods: ['generateContent'],
          },
          {
            name: 'models/gemini-embedding-001',
            supportedGenerationMethods: ['embedContent'],
          },
          {
            name: 'models/imagen-4',
            supportedGenerationMethods: ['predict'],
          },
        ],
      }),
    );

    const lists = await service.list(user, 'org-1');

    expect(authorization.authorize).toHaveBeenCalledWith(
      expect.anything(),
      'view',
      user,
      'org-1',
    );
    expect(lists).toEqual([
      {
        provider: AiProvider.GOOGLE,
        name: 'Google (Gemini)',
        models: [{ id: 'gemini-2.5-pro', name: 'Gemini 2.5 Pro' }],
        error: null,
      },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url as string).toContain('generativelanguage.googleapis.com');
    expect(init?.headers).toMatchObject({ 'x-goog-api-key': 'key-GOOGLE' });
  });

  it('keeps chat models from OpenAI, newest first', async () => {
    prisma.aiProviderKey.findMany.mockResolvedValue([
      { provider: AiProvider.OPENAI },
    ]);
    fetchMock.mockResolvedValue(
      json({
        data: [
          { id: 'gpt-old', created: 1 },
          { id: 'text-embedding-3-large', created: 5 },
          { id: 'gpt-new', created: 9 },
          { id: 'whisper-1', created: 3 },
        ],
      }),
    );

    const [openai] = await service.list(user, 'org-1');

    expect(openai.models.map((m) => m.id)).toEqual(['gpt-new', 'gpt-old']);
  });

  it('reports a rejected key instead of failing the whole list', async () => {
    prisma.aiProviderKey.findMany.mockResolvedValue([
      { provider: AiProvider.ANTHROPIC },
      { provider: AiProvider.GOOGLE },
    ]);
    fetchMock.mockImplementation((url) =>
      Promise.resolve(
        (url as string).includes('anthropic')
          ? json({ error: 'invalid x-api-key' }, 401)
          : json({ models: [] }),
      ),
    );

    const [anthropic, google] = await service.list(user, 'org-1');

    expect(anthropic.models).toEqual([]);
    expect(anthropic.error).toMatch(/rejected this API key/);
    expect(google.error).toBeNull();
  });

  it('caches a list per key', async () => {
    prisma.aiProviderKey.findMany.mockResolvedValue([
      { provider: AiProvider.ANTHROPIC },
    ]);
    fetchMock.mockImplementation(() =>
      Promise.resolve(
        json({ data: [{ id: 'claude-x', display_name: 'Claude X' }] }),
      ),
    );

    await service.list(user, 'org-1');
    const [anthropic] = await service.list(user, 'org-1');

    expect(anthropic.models).toEqual([{ id: 'claude-x', name: 'Claude X' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
