import {
  BadGatewayException,
  HttpException,
  HttpStatus,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AiModelError } from '@nestjs/ai';
import { APICallError } from 'ai';
import { PROVIDER_DEFINITIONS } from '../ai/ai-providers.js';
import type { AiProvider } from '../generated/prisma/enums.js';

/**
 * A failed answer → what the user is told: the provider's own reason (it's
 * the organisation's key, so nothing of ours leaks), or a generic one. Says
 * whose problem it is: an overloaded provider isn't the user's setup.
 */
export function describe(error: unknown, provider: AiProvider): HttpException {
  const name = PROVIDER_DEFINITIONS[provider].name;
  const short = name.replace(/ \(.*\)$/, '');
  const attempts = error instanceof AiModelError ? error.attempts : [];
  // The chosen model's own failure (its last try): `provider` is its
  // provider, and a backup's failure, from another provider, would be told
  // under the wrong name.
  const own = attempts.filter(
    (a) => a.model.modelId === attempts[0]?.model.modelId,
  );
  const cause = error instanceof AiModelError ? own.at(-1)?.error : error;
  const triedBackups =
    new Set(attempts.map((a) => a.model.modelId)).size > 1
      ? ' The backup models were unavailable too.'
      : '';
  if (APICallError.isInstance(cause)) {
    const status = cause.statusCode;
    if (status === 401 || status === 403) {
      return new UnprocessableEntityException(
        `${name} rejected the API key. Update it in Settings → AI accounts.`,
      );
    }
    if (status === 429) {
      return new HttpException(
        `${short} is rate limiting this key, or it's out of credit. Try again in a minute.${triedBackups}`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (status === undefined || status >= 500) {
      return new ServiceUnavailableException(
        `${short} is overloaded right now. That's on ${short}'s side, not your setup: try again in a minute, or pick another model in Settings → Models.${triedBackups}`,
      );
    }
    return new BadGatewayException(
      `${short} couldn't answer: ${cause.message}`,
    );
  }
  if (error instanceof HttpException) return error;
  if (error instanceof AiModelError) {
    // Timeouts and network failures, after the retries.
    return new ServiceUnavailableException(
      `${short} didn't answer in time. Try again in a minute.${triedBackups}`,
    );
  }
  return new BadGatewayException(`${short} couldn't answer. Try again.`);
}
