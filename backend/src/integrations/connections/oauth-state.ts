import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** How long a sign-in at Google may take before its `state` is refused. */
const TTL_MS = 10 * 60_000;

interface State {
  /** The user connecting. */
  userId: string;
  provider: string;
  /** The integration being connected (its scopes are asked for). */
  integration?: string;
  /** Where in the app to send the user back to (a path, e.g. the chat they connected from). */
  returnTo?: string;
}

/**
 * The OAuth `state`: who started connecting, signed (HMAC-SHA256 with
 * JWT_SECRET) so the callback, which Google calls without our token, knows
 * whose account to store, and can't be forged or replayed after 10 minutes.
 */
export function signState(state: State, secret: string, now = Date.now()) {
  const payload = Buffer.from(
    JSON.stringify({
      u: state.userId,
      p: state.provider,
      i: state.integration,
      r: state.returnTo,
      n: randomBytes(8).toString('base64url'),
      e: now + TTL_MS,
    }),
  ).toString('base64url');
  return `${payload}.${mac(payload, secret)}`;
}

/** The state's contents, or null if it's tampered with, expired or not ours. */
export function verifyState(
  value: string,
  secret: string,
  now = Date.now(),
): State | null {
  const [payload, signature, ...rest] = value.split('.');
  if (!payload || !signature || rest.length) return null;
  const expected = Buffer.from(mac(payload, secret));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected))
    return null;
  try {
    const { u, p, i, r, e } = JSON.parse(
      Buffer.from(payload, 'base64url').toString('utf8'),
    ) as {
      u?: unknown;
      p?: unknown;
      i?: unknown;
      r?: unknown;
      e?: unknown;
    };
    if (typeof u !== 'string' || typeof p !== 'string' || typeof e !== 'number')
      return null;
    if (e < now) return null;
    return {
      userId: u,
      provider: p,
      ...(typeof i === 'string' && { integration: i }),
      ...(typeof r === 'string' && isAppPath(r) && { returnTo: r }),
    };
  } catch {
    return null;
  }
}

function mac(payload: string, secret: string) {
  return createHmac('sha256', secret)
    .update(`oauth-state:${payload}`)
    .digest('base64url');
}

/** A path within the web app, with its query ("/agents/…?c=…"), never another site ("//evil.com", "https:…"). */
export function isAppPath(path: string): boolean {
  return APP_PATH.test(path);
}

export const APP_PATH = /^\/(?![/\\])[A-Za-z0-9\-._~/?=&]*$/;
