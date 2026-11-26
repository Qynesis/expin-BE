import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileKey } from './file-store.js';
import { LocalFileStore } from './local-file-store.js';

describe('LocalFileStore', () => {
  let dir: string;
  let store: LocalFileStore;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'exin-store-'));
    store = new LocalFileStore(dir);
  });
  afterEach(() => rm(dir, { recursive: true, force: true }));

  it('writes, reads and removes', async () => {
    const key = fileKey('abcDEF123_-xyz', new Date('2026-11-24T00:00:00Z'));
    expect(key).toBe('files/2026/11/abcDEF123_-xyz');
    await store.put(key, Buffer.from('receipt'));
    expect((await store.read(key)).toString()).toBe('receipt');
    await store.remove(key);
    await expect(store.read(key)).rejects.toThrow();
    await store.remove(key); // removing twice is fine
  });

  it('never lets a key escape the storage folder', async () => {
    await expect(store.put('../outside', Buffer.from('x'))).rejects.toThrow(/Unsafe/);
    await expect(store.put('/etc/passwd', Buffer.from('x'))).rejects.toThrow(/Unsafe/);
    await expect(store.read('a/../../b')).rejects.toThrow(/Unsafe/);
  });
});
