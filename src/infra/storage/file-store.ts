import { DomainError } from '../../common/errors/domain.error.js';

/**
 * Where uploaded files' bytes live. Services depend on this abstract class only, so switching
 * local disk ↔ Cloudinary is one env var (STORAGE_DRIVER) and no code change.
 *
 * Keys look like files/2026/11/<fileId>. Postgres keeps the metadata (StoredFile).
 */
export abstract class FileStore {
  abstract readonly driver: 'cloudinary' | 'local';
  abstract put(key: string, data: Buffer, contentType: string): Promise<void>;
  abstract read(key: string): Promise<Buffer>;
  abstract remove(key: string): Promise<void>;
  /** A short-lived download link straight from storage, or null when the driver has none (local). */
  abstract signedUrl(key: string, filename: string, expiresInSeconds: number): Promise<string | null>;
  /** For readiness checks. */
  abstract ping(): Promise<void>;
}

const KEY = /^[A-Za-z0-9/_-]{1,300}$/;

/** Keys are built by our code, never from user input – but check anyway so "../" can never escape. */
export function assertSafeKey(key: string): void {
  if (!KEY.test(key) || key.includes('..') || key.startsWith('/')) throw new Error(`Unsafe storage key: ${key}`);
}

/** files/2026/11/<id> – grouped by month so the bucket stays easy to browse and back up. */
export const fileKey = (fileId: string, at: Date = new Date()): string =>
  `files/${at.getUTCFullYear()}/${String(at.getUTCMonth() + 1).padStart(2, '0')}/${fileId}`;

/**
 * Storage failures for people: the provider being down is a 502 PROVIDER_FAILED ("try again"),
 * a file whose bytes are gone is a 404. The original error rides along as `cause` for the logs.
 */
export function storageFailed(action: 'save' | 'read' | 'delete', cause: unknown): DomainError {
  const verb = action === 'save' ? 'save the file' : action === 'read' ? 'open the file' : 'delete the file';
  const err = new DomainError(502, `The file store did not answer, so we could not ${verb}. Please try again.`, undefined, 'PROVIDER_FAILED');
  Object.defineProperty(err, 'cause', { value: cause, enumerable: false });
  return err;
}

export const fileMissing = (): DomainError => new DomainError(404, 'The stored file is missing. Upload it again.');
