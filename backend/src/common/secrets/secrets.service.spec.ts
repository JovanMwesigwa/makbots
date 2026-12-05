import { randomBytes } from 'node:crypto';
import { SecretsService } from './secrets.service.js';

describe('SecretsService', () => {
  const withKey = (key: string | undefined) => {
    const previous = process.env.SECRETS_ENCRYPTION_KEY;
    const set = (value: string | undefined) => {
      // Assigning undefined would store the string "undefined".
      if (value === undefined) delete process.env.SECRETS_ENCRYPTION_KEY;
      else process.env.SECRETS_ENCRYPTION_KEY = value;
    };
    set(key);
    try {
      return new SecretsService();
    } finally {
      set(previous);
    }
  };
  const service = withKey(randomBytes(32).toString('base64'));

  it('round-trips, with a fresh IV each time', () => {
    const a = service.encrypt('sk-ant-secret-1234');
    const b = service.encrypt('sk-ant-secret-1234');
    expect(a).not.toBe(b);
    expect(a).not.toContain('secret');
    expect(service.decrypt(a)).toBe('sk-ant-secret-1234');
  });

  it('rejects tampered values and other keys', () => {
    const value = service.encrypt('sk-ant-secret-1234');
    const [v, iv, tag, data] = value.split(':');
    const flipped = Buffer.from(data, 'base64');
    flipped[0] ^= 1;
    expect(() =>
      service.decrypt([v, iv, tag, flipped.toString('base64')].join(':')),
    ).toThrow();
    const other = withKey(randomBytes(32).toString('base64'));
    expect(() => other.decrypt(value)).toThrow();
  });

  it('refuses a missing or wrong-size key', () => {
    expect(() => withKey(undefined)).toThrow(/not set/);
    expect(() => withKey(randomBytes(16).toString('base64'))).toThrow(
      /32 bytes/,
    );
  });
});
