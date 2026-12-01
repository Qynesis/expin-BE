/**
 * A short memory of "this token belongs to this person", so a busy screen does not pay a database
 * round trip (~0.25 s from Bangladesh to the database) on every request just to check the sign-in.
 *
 * Safety:
 *   - entries live AUTH_CACHE_TTL_MS at most (15 s by default; 0 turns the cache off)
 *   - the session's own expiry is still checked on every hit
 *   - any change to a session, user or role in this process clears the whole cache at once
 *     (forgetSignedInUsers) – a hold, a role change or a password reset is live immediately here
 *   - with several worker processes, another worker can serve the old answer for at most the TTL
 *   - only the token's SHA-256 digest is used as the key; the token itself is never kept
 */
import type { AuthUser } from '../types/auth-context.js';

export type CachedUser = Omit<AuthUser, 'requestId' | 'ip'>;

interface Entry {
  user: CachedUser;
  /** the session's own expiry (ms) */
  expiresAt: number;
  /** when this entry must be read from the database again (ms) */
  until: number;
}

const MAX_ENTRIES = 5_000;

export class AuthCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly ttlMs: number) {}

  get(digest: string, now = Date.now()): CachedUser | null {
    if (this.ttlMs <= 0) return null;
    const e = this.entries.get(digest);
    if (!e) return null;
    if (e.until <= now || e.expiresAt <= now) {
      this.entries.delete(digest);
      return null;
    }
    return e.user;
  }

  set(digest: string, user: CachedUser, sessionExpiresAt: number, now = Date.now()): void {
    if (this.ttlMs <= 0) return;
    if (this.entries.size >= MAX_ENTRIES) {
      // Map keeps insertion order: drop the oldest tenth in one go
      let drop = Math.ceil(MAX_ENTRIES / 10);
      for (const k of this.entries.keys()) {
        this.entries.delete(k);
        if (--drop === 0) break;
      }
    }
    this.entries.set(digest, { user, expiresAt: sessionExpiresAt, until: now + this.ttlMs });
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}

const listeners = new Set<() => void>();

/** Call after any change to users, roles or sessions has been committed. */
export function forgetSignedInUsers(): void {
  for (const l of listeners) l();
}

/** SessionService registers its cache here, so other modules need not inject it. */
export function onForgetSignedInUsers(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
