import { createHash, randomBytes } from 'node:crypto';

/** A session token: 32 random bytes, sent to the browser once. Only its digest is stored. */
export const newToken = (): string => randomBytes(32).toString('hex');

export const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');

/** File ids are short and URL-safe (StoredFile.id is VarChar(24)). */
export const newFileId = (): string => randomBytes(16).toString('base64url').slice(0, 22);
