import { Injectable } from '@nestjs/common';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const VERSION = 'v1';

/**
 * Encrypts secrets (AI provider API keys) at rest with AES-256-GCM.
 * The key comes from SECRETS_ENCRYPTION_KEY: 32 bytes, base64
 * (`openssl rand -base64 32`). Changing it makes stored secrets unreadable.
 *
 * Format: `v1:<iv>:<auth tag>:<ciphertext>`, each part base64.
 */
@Injectable()
export class SecretsService {
  private readonly key: Buffer;

  constructor() {
    const raw = process.env.SECRETS_ENCRYPTION_KEY;
    if (!raw)
      throw new Error('SECRETS_ENCRYPTION_KEY is not set (see .env.example)');
    this.key = Buffer.from(raw, 'base64');
    if (this.key.length !== 32) {
      throw new Error(
        'SECRETS_ENCRYPTION_KEY must be 32 bytes, base64 (openssl rand -base64 32)',
      );
    }
  }

  encrypt(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext, 'utf8'),
      cipher.final(),
    ]);
    return [VERSION, iv, cipher.getAuthTag(), ciphertext]
      .map((part) =>
        typeof part === 'string' ? part : part.toString('base64'),
      )
      .join(':');
  }

  /** Throws if the value was tampered with or encrypted with another key. */
  decrypt(value: string): string {
    const [version, iv, tag, ciphertext] = value.split(':');
    if (version !== VERSION || !iv || !tag || ciphertext === undefined) {
      throw new Error('Unrecognised secret format');
    }
    const decipher = createDecipheriv(
      'aes-256-gcm',
      this.key,
      Buffer.from(iv, 'base64'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  }
}
