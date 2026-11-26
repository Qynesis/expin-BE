import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { assertSafeKey, fileMissing, FileStore, storageFailed } from './file-store.js';

/** Development storage on the local disk (STORAGE_DRIVER=local). Not for production: not shared between servers. */
export class LocalFileStore extends FileStore {
  readonly driver = 'local' as const;
  private readonly root: string;

  constructor(dir: string) {
    super();
    this.root = resolve(dir);
  }

  private path(key: string): string {
    assertSafeKey(key);
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + '/')) throw new Error(`Storage key escapes the root: ${key}`);
    return p;
  }

  async put(key: string, data: Buffer): Promise<void> {
    const p = this.path(key);
    await mkdir(dirname(p), { recursive: true });
    // write to a temp file, then rename: a crash never leaves half a file behind
    const tmp = `${p}.${randomBytes(6).toString('hex')}.tmp`;
    await writeFile(tmp, data, { mode: 0o600 });
    await rename(tmp, p);
  }

  async read(key: string): Promise<Buffer> {
    const p = this.path(key); // an unsafe key is a bug: it stays a 500, never a "try again"
    try {
      return await readFile(p);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') throw fileMissing();
      throw storageFailed('read', err);
    }
  }

  async remove(key: string): Promise<void> {
    await rm(this.path(key), { force: true });
  }

  async signedUrl(): Promise<null> {
    return null;
  }

  async ping(): Promise<void> {
    await mkdir(this.root, { recursive: true });
  }
}
