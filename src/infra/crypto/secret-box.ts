/**
 * Encrypts integration keys at rest (docs 05 §5.6): AES-256-GCM, a fresh 12-byte IV per write,
 * stored as `v1:<iv>:<tag>:<ciphertext>` (base64). Reading tries the current key, then the old one
 * (SECRETS_KEY_OLD) while keys are being rotated.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export class SecretBox {
  private readonly keys: Buffer[];

  constructor(current: Buffer, old?: Buffer) {
    if (current.length !== 32) throw new Error('The secrets key must be 32 bytes');
    this.keys = old ? [current, old] : [current];
  }

  /** From env: SECRETS_KEY (base64), or in development a key derived from a dev secret. */
  static fromEnv(env: { SECRETS_KEY?: string; SECRETS_KEY_OLD?: string; AUTH_CODE_SECRET: string }): SecretBox {
    const current = env.SECRETS_KEY ? Buffer.from(env.SECRETS_KEY, 'base64') : createHash('sha256').update(`exin-dev-secrets:${env.AUTH_CODE_SECRET}`).digest();
    return new SecretBox(current, env.SECRETS_KEY_OLD ? Buffer.from(env.SECRETS_KEY_OLD, 'base64') : undefined);
  }

  seal(value: unknown): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.keys[0], iv);
    const body = Buffer.concat([c.update(JSON.stringify(value), 'utf8'), c.final()]);
    return ['v1', iv.toString('base64'), c.getAuthTag().toString('base64'), body.toString('base64')].join(':');
  }

  open<T>(box: string): T {
    const [v, iv, tag, body] = box.split(':');
    if (v !== 'v1' || !iv || !tag || !body) throw new Error('Unknown secret format');
    for (const key of this.keys) {
      try {
        const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64'));
        d.setAuthTag(Buffer.from(tag, 'base64'));
        return JSON.parse(Buffer.concat([d.update(Buffer.from(body, 'base64')), d.final()]).toString('utf8')) as T;
      } catch {
        // wrong key: try the next (rotation)
      }
    }
    throw new Error('Cannot read a saved secret – was SECRETS_KEY changed without SECRETS_KEY_OLD?');
  }
}
