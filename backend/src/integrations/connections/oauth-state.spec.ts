import { signState, verifyState } from './oauth-state.js';

describe('OAuth state', () => {
  const secret = 'a-test-secret-that-is-long-enough!!';
  const state = { userId: 'user-1', provider: 'google' };

  it('round-trips, and differs each time', () => {
    const a = signState(state, secret);
    expect(verifyState(a, secret)).toEqual(state);
    expect(signState(state, secret)).not.toBe(a);
  });

  it('refuses a tampered, foreign or expired state', () => {
    const value = signState(state, secret);
    const [payload, mac] = value.split('.');
    const forged = Buffer.from(
      JSON.stringify({ u: 'someone-else', p: 'google', n: 'x', e: 9e15 }),
    ).toString('base64url');
    expect(verifyState(`${forged}.${mac}`, secret)).toBeNull();
    expect(verifyState(`${payload}.${mac}x`, secret)).toBeNull();
    expect(verifyState(value, 'another-secret-entirely-1234567890')).toBeNull();
    expect(verifyState(value, secret, Date.now() + 11 * 60_000)).toBeNull();
    expect(verifyState('garbage', secret)).toBeNull();
  });
});
