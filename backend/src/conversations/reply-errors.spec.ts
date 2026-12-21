import { AiModelError } from '@nestjs/ai';
import { APICallError } from 'ai';
import { AiProvider } from '../generated/prisma/enums.js';
import { describe as describeError } from './reply-errors.js';

const callError = (statusCode: number, message: string) =>
  new APICallError({
    message,
    url: 'https://example.test',
    requestBodyValues: {},
    statusCode,
  });

const attempt = (modelId: string, error: unknown) => ({
  model: { provider: 'x', modelId },
  attempt: 1,
  error,
});

describe('describe (a failed reply)', () => {
  it("tells the chosen model's failure, not a backup's from another provider", () => {
    const error = new AiModelError([
      attempt('gemini-flash-latest', callError(503, 'overloaded')),
      attempt('gemini-flash-latest', callError(503, 'overloaded')),
      attempt(
        'gpt-live-1.2',
        callError(404, 'The model `gpt-live-1.2` does not exist'),
      ),
    ] as never);

    const message = describeError(error, AiProvider.GOOGLE).message;

    expect(message).toContain('is overloaded right now');
    expect(message).toContain('The backup models were unavailable too.');
    expect(message).not.toContain('gpt-live');
  });
});
