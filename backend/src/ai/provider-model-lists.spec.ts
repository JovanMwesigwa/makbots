import { AiProvider } from '../generated/prisma/enums.js';
import { pickDefaultModel, rankModels } from './provider-model-lists.js';

const ids = (...list: string[]) => list.map((id) => ({ id, name: id }));

describe('pickDefaultModel', () => {
  it("takes the newest stable model of Anthropic's and OpenAI's lists", () => {
    expect(
      pickDefaultModel(
        AiProvider.ANTHROPIC,
        ids('claude-x-6-preview', 'claude-opus-5-5', 'claude-haiku-5-5'),
      )?.id,
    ).toBe('claude-opus-5-5');
    expect(
      pickDefaultModel(AiProvider.OPENAI, ids('gpt-9-mini', 'gpt-9', 'gpt-8'))
        ?.id,
    ).toBe('gpt-9');
  });

  it("takes Google's newest Flash preview first, then its -latest alias", () => {
    const listed = ids(
      'gemini-2.5-flash',
      'gemini-flash-latest',
      'gemini-2.5-flash-preview-05-20',
      'gemini-3-flash-preview',
      'gemini-3-pro-preview',
      'gemini-3-flash-lite-preview',
    );
    expect(
      rankModels(AiProvider.GOOGLE, listed)
        .map((m) => m.id)
        .slice(0, 4),
    ).toEqual([
      'gemini-3-flash-preview',
      'gemini-2.5-flash-preview-05-20',
      'gemini-flash-latest',
      'gemini-2.5-flash',
    ]);
  });

  it("takes Google's Flash first without previews: its -latest alias, then the newest version", () => {
    const listed = ids(
      'gemini-2.0-flash',
      'gemini-2.5-flash',
      'gemini-2.5-pro',
      'gemini-3.0-pro-preview',
      'gemini-2.5-flash-lite',
    );
    expect(pickDefaultModel(AiProvider.GOOGLE, listed)?.id).toBe(
      'gemini-2.5-flash',
    );
    expect(
      pickDefaultModel(AiProvider.GOOGLE, [
        ...listed,
        ...ids('gemini-flash-latest'),
      ])?.id,
    ).toBe('gemini-flash-latest');
    // Pro after Flash, the newest of each first.
    expect(
      rankModels(AiProvider.GOOGLE, listed)
        .map((m) => m.id)
        .slice(0, 3),
    ).toEqual(['gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-pro']);
  });

  it('takes Gemini Flash-Lite Latest first when Google lists it', () => {
    const listed = ids(
      'gemini-2.5-flash',
      'gemini-flash-latest',
      'gemini-3-flash-preview',
      'gemini-flash-lite-latest',
      'gemini-2.5-flash-lite',
    );
    expect(
      rankModels(AiProvider.GOOGLE, listed)
        .map((m) => m.id)
        .slice(0, 3),
    ).toEqual([
      'gemini-flash-lite-latest',
      'gemini-3-flash-preview',
      'gemini-flash-latest',
    ]);
  });

  it('falls back to the first model, and to nothing for an empty list', () => {
    expect(pickDefaultModel(AiProvider.OPENAI, ids('gpt-9-mini'))?.id).toBe(
      'gpt-9-mini',
    );
    expect(pickDefaultModel(AiProvider.ANTHROPIC, [])).toBeUndefined();
  });
});
