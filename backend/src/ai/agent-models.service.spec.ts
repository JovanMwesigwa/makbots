import { UnprocessableEntityException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { AiConfigurationError, AiModule, AiService } from '@nestjs/ai';
import { fakeModel } from '@nestjs/ai/testing';
import { AiProvider } from '../generated/prisma/enums.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { AgentModels } from './agent-models.service.js';
import { unconfiguredModel } from './unconfigured-model.js';

type ModelInfo = { provider: string; modelId: string };

describe('AgentModels', () => {
  const prisma = {
    agent: { findUnique: vi.fn() },
    organisationSettings: { findUnique: vi.fn() },
  };
  const settings = { apiKeyFor: vi.fn() };
  let models: AgentModels;

  beforeEach(async () => {
    vi.resetAllMocks();
    const moduleRef = await Test.createTestingModule({
      providers: [
        AgentModels,
        { provide: PrismaService, useValue: prisma },
        { provide: SettingsService, useValue: settings },
      ],
    }).compile();
    models = moduleRef.get(AgentModels);
  });

  it("uses the agent's own model with its organisation's key", async () => {
    prisma.agent.findUnique.mockResolvedValue({
      name: 'mak',
      organisationId: 'org-1',
      aiProvider: AiProvider.OPENAI,
      model: 'gpt-x',
    });
    settings.apiKeyFor.mockResolvedValue('sk-test');

    const resolved = await models.forAgent('agent-1');

    expect(settings.apiKeyFor).toHaveBeenCalledWith('org-1', AiProvider.OPENAI);
    expect(resolved.provider).toBe(AiProvider.OPENAI);
    expect((resolved.model as ModelInfo).modelId).toBe('gpt-x');
    expect((resolved.model as ModelInfo).provider).toMatch(/^openai/);
  });

  it("falls back to the organisation's default model", async () => {
    prisma.agent.findUnique.mockResolvedValue({
      name: 'mak',
      organisationId: 'org-1',
      aiProvider: null,
      model: null,
    });
    prisma.organisationSettings.findUnique.mockResolvedValue({
      defaultAiProvider: AiProvider.ANTHROPIC,
      defaultModel: 'claude-opus-5-5',
    });
    settings.apiKeyFor.mockResolvedValue('sk-ant-test');

    const resolved = await models.forAgent('agent-1');

    expect((resolved.model as ModelInfo).modelId).toBe('claude-opus-5-5');
    expect((resolved.model as ModelInfo).provider).toMatch(/^anthropic/);
  });

  it('builds OpenAI-compatible providers from the registry (Groq)', async () => {
    prisma.agent.findUnique.mockResolvedValue({
      name: 'mak',
      organisationId: 'org-1',
      aiProvider: AiProvider.GROQ,
      model: 'llama-4-maverick',
    });
    settings.apiKeyFor.mockResolvedValue('gsk-test');

    const resolved = await models.forAgent('agent-1');

    expect((resolved.model as ModelInfo).modelId).toBe('llama-4-maverick');
    expect((resolved.model as ModelInfo).provider).toMatch(/^groq/);
  });

  it('refuses when no model is chosen', async () => {
    prisma.agent.findUnique.mockResolvedValue({
      name: 'mak',
      organisationId: 'org-1',
      aiProvider: null,
      model: null,
    });
    prisma.organisationSettings.findUnique.mockResolvedValue(null);

    await expect(models.forAgent('agent-1')).rejects.toThrow(
      /mak has no AI model/,
    );
  });

  it("refuses when the provider's key is missing", async () => {
    prisma.organisationSettings.findUnique.mockResolvedValue({
      defaultAiProvider: AiProvider.GOOGLE,
      defaultModel: 'gemini-x',
    });
    settings.apiKeyFor.mockResolvedValue(null);

    await expect(models.forOrganisation('org-1')).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });
});

describe('AiService with the unconfigured default', () => {
  async function aiService() {
    const moduleRef = await Test.createTestingModule({
      imports: [
        AiModule.forRoot({
          models: { default: unconfiguredModel },
          defaults: { retry: false },
        }),
      ],
    }).compile();
    return moduleRef.get(AiService);
  }

  it('refuses calls that name no model', async () => {
    const ai = await aiService();
    await expect(ai.generateText({ prompt: 'hi' })).rejects.toBeInstanceOf(
      AiConfigurationError,
    );
  });

  it('runs calls on the model they pass', async () => {
    const ai = await aiService();
    const model = fakeModel('Brief is ready.');

    const result = await ai.generateText({
      model,
      instructions: 'You are mak.',
      prompt: 'Write the brief',
    });

    expect(result.text).toBe('Brief is ready.');
    expect(model.lastCall?.instructions).toBe('You are mak.');
  });
});
