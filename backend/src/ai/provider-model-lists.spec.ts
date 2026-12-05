import { AiProvider } from '../generated/prisma/enums.js';
import { pickDefaultModel } from './provider-model-lists.js';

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

  it("takes Google's highest stable version, Pro first", () => {
    expect(
      pickDefaultModel(
        AiProvider.GOOGLE,
        ids(
          'gemini-2.0-flash',
          'gemini-2.5-flash',
          'gemini-2.5-pro',
          'gemini-3.0-pro-preview',
          'gemini-2.5-flash-lite',
        ),
      )?.id,
    ).toBe('gemini-2.5-pro');
  });

  it('falls back to the first model, and to nothing for an empty list', () => {
    expect(pickDefaultModel(AiProvider.OPENAI, ids('gpt-9-mini'))?.id).toBe(
      'gpt-9-mini',
    );
    expect(pickDefaultModel(AiProvider.ANTHROPIC, [])).toBeUndefined();
  });
});
