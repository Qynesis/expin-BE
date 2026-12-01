import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import type { Db } from '../../shared/domain/types.js';
import { isAdminUser } from '../../common/access.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { maskForRole } from './books-mask.js';
import { booksSql, type BookRows } from './books-sql.js';
import { toDb } from './books-projection.js';

interface Cached {
  key: string;
  db: Db;
  at: number;
}

/**
 * The company's books in the app's shape (`Db`), for everything the app works out from them:
 * insights, notifications, the dashboard, the chart of accounts, the assistant, the backup.
 *
 *   get()   1 small query (the books version) when nothing changed since the last call;
 *           otherwise 1 more query that reads every table at once (books-sql.ts) and maps it.
 *
 * The cache key is Company.booksVersion (bumped by every change) plus Company.updatedAt.
 * Concurrent callers share one load. The cached object is never changed by callers: the shared
 * calc functions are pure, and they memoise per books object, so a second report is nearly free.
 */
@Injectable()
export class BooksService {
  private readonly logger = new Logger('Books');
  private cached?: Cached;
  private loading?: { key: string; promise: Promise<Db> };

  constructor(private readonly prisma: PrismaService) {}

  /** Changes whenever anything in the books changes. */
  async version(): Promise<string> {
    const [row] = await this.prisma.$queryRaw<{ v: number; u: Date }[]>`SELECT "booksVersion" AS v, "updatedAt" AS u FROM "Company" WHERE id = 1`;
    return row ? `${row.v}:${row.u.getTime()}` : '0';
  }

  async get(): Promise<Db> {
    const key = await this.version();
    if (this.cached?.key === key) return this.cached.db;
    if (this.loading?.key === key) return this.loading.promise;
    const promise = this.load(key).finally(() => {
      if (this.loading?.promise === promise) this.loading = undefined;
    });
    this.loading = { key, promise };
    return promise;
  }

  /**
   * The books one person may see (books-mask.ts), cached per books version and per what decides the
   * mask (the role's screens and "see" flags, the linked employee, and the user for non-admins).
   */
  async forUser(who: AuthUser): Promise<{ version: string; db: Db }> {
    const db = await this.get();
    const version = this.cached?.key ?? (await this.version());
    const key = [version, JSON.stringify(who.perms), JSON.stringify(who.see), who.roleKey, who.employeeId ?? '', isAdminUser(who) ? '' : who.userId].join('|');
    let hit = this.masked.get(key);
    if (!hit) {
      hit = maskForRole(db, who);
      if (this.masked.size >= 50) this.masked.clear(); // bounded; rebuilt on demand
      this.masked.set(key, hit);
    }
    return { version, db: hit };
  }

  private readonly masked = new Map<string, Db>();

  private async load(key: string): Promise<Db> {
    const started = Date.now();
    const [row] = await this.prisma.$queryRawUnsafe<{ books: BookRows }[]>(booksSql());
    const db = toDb(row.books);
    this.cached = { key, db, at: Date.now() };
    this.masked.clear();
    this.logger.debug({ ms: Date.now() - started, products: db.products.length, invoices: db.invoices.length }, 'Books rebuilt from the tables');
    return db;
  }
}
