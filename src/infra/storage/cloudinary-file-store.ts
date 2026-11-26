/**
 * Receipts and slips on Cloudinary (STORAGE_DRIVER=cloudinary).
 *
 *   private   uploaded as type "authenticated": there is no public URL. Files are served through
 *             the API (GET /files/:id/download) or 5-minute signed links (GET /files/:id/link).
 *   raw       resource type "raw" for photos and PDFs alike: stored exactly as uploaded, and not
 *             subject to Cloudinary's "PDF delivery" restriction on free accounts.
 *   folder    every file is under CLOUDINARY_FOLDER (default "exin"): exin/files/2026/11/<id>
 */
import { v2 as cloudinary, type UploadApiResponse } from 'cloudinary';
import { assertSafeKey, fileMissing, FileStore, storageFailed } from './file-store.js';

export interface CloudinaryOptions {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}

const OPTIONS = { resource_type: 'raw', type: 'authenticated' } as const;
/** The Admin API (ping) is rate limited – health checks reuse a recent answer. */
const PING_CACHE_MS = 5 * 60_000;

export class CloudinaryFileStore extends FileStore {
  readonly driver = 'cloudinary' as const;
  private readonly folder: string;
  private lastPing: { at: number; ok: boolean; error?: unknown } | null = null;

  constructor(opts: CloudinaryOptions) {
    super();
    this.folder = opts.folder.replace(/^\/+|\/+$/g, '');
    cloudinary.config({ cloud_name: opts.cloudName, api_key: opts.apiKey, api_secret: opts.apiSecret, secure: true });
  }

  private publicId(key: string): string {
    assertSafeKey(key);
    return this.folder ? `${this.folder}/${key}` : key;
  }

  put(key: string, data: Buffer): Promise<void> {
    const public_id = this.publicId(key);
    return new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { ...OPTIONS, public_id, overwrite: false, unique_filename: false, use_filename: false },
        (err?: { message?: string; http_code?: number }, result?: UploadApiResponse) => {
          if (err || !result) reject(storageFailed('save', new Error(`Cloudinary upload failed: ${err?.message ?? 'no result'}`)));
          else resolve();
        },
      );
      stream.end(data);
    });
  }

  /** A signed, short-lived Admin download URL (works for "authenticated" files). */
  private downloadUrl(key: string, seconds: number, attachment: boolean): string {
    return cloudinary.utils.private_download_url(this.publicId(key), '', {
      ...OPTIONS,
      expires_at: Math.floor(Date.now() / 1000) + seconds,
      attachment,
    });
  }

  async read(key: string): Promise<Buffer> {
    const url = this.downloadUrl(key, 60, false); // an unsafe key is a bug, not a provider failure
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw storageFailed('read', err); // network down or the 30 s timeout
    }
    if (res.status === 404) throw fileMissing();
    if (!res.ok) throw storageFailed('read', new Error(`Cloudinary download failed (${res.status})`));
    return Buffer.from(await res.arrayBuffer());
  }

  async remove(key: string): Promise<void> {
    const r = (await cloudinary.uploader.destroy(this.publicId(key), { ...OPTIONS, invalidate: true })) as { result?: string };
    if (r.result !== 'ok' && r.result !== 'not found') throw new Error(`Cloudinary delete failed: ${r.result ?? 'unknown'}`);
  }

  async signedUrl(key: string, _filename: string, expiresInSeconds: number): Promise<string> {
    return this.downloadUrl(key, expiresInSeconds, true);
  }

  async ping(): Promise<void> {
    if (!this.lastPing || Date.now() - this.lastPing.at > PING_CACHE_MS) {
      try {
        await cloudinary.api.ping();
        this.lastPing = { at: Date.now(), ok: true };
      } catch (error) {
        this.lastPing = { at: Date.now(), ok: false, error };
      }
    }
    if (!this.lastPing.ok) throw new Error('Cloudinary is not reachable or the credentials are wrong');
  }
}
