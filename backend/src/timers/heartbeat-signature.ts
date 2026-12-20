import { createHmac, timingSafeEqual } from 'node:crypto';

/** The header the api-worker's heartbeat carries. */
export const HEARTBEAT_HEADER = 'x-makbots-heartbeat';

/**
 * Proof a heartbeat came from the api-worker: an HMAC of a fixed label with
 * JWT_SECRET, which the Worker has too (it passes it to this container). No
 * secret of its own to set up.
 */
export function heartbeatSignature(secret: string): string {
  return createHmac('sha256', secret).update('makbots-heartbeat').digest('hex');
}

/** Whether a header value is the heartbeat's signature. */
export function isHeartbeat(
  value: string | undefined,
  secret: string | undefined,
): boolean {
  if (!value || !secret) return false;
  const expected = Buffer.from(heartbeatSignature(secret));
  const given = Buffer.from(value);
  return given.length === expected.length && timingSafeEqual(given, expected);
}
