import { Body, Controller, Get, Header, HttpCode, Post, Query, Res } from '@nestjs/common';
import { z } from 'zod';
import type { Response } from 'express';
import { requireAdmin } from '../../common/access.js';
import { LongRunning } from '../../core/interceptors/timeout.interceptor.js';
import { todayISO } from '../../common/dates.js';
import { Ctx, SuperadminOnly } from '../auth/decorators/auth.decorators.js';
import type { AuthUser } from '../auth/types/auth-context.js';
import { BooksRestoreService } from './books-restore.service.js';
import { BooksService } from './books.service.js';

/**
 * GET /api/v1/export/books     admin: the whole books as one JSON file, in the app's own format
 *                              (the Settings → Backup button). Same shape the app can load.
 * GET /api/v1/books/version    signed in: changes whenever anything changes – cheap polling
 * GET /api/v1/books?v=…        signed in: the books this person may see, in the app's `Db` shape
 *                              (books-mask.ts) → { version, db }; with ?v= equal to the current
 *                              version → { same: true, version } and nothing is built or sent.
 *                              Read-only: changes go through the REST routes.
 * POST /api/v1/books/restore?dryRun=true
 *                              Superadmin: a backup file (the JSON from export/books, or the
 *                              browser app's backup) replaces every business record in one
 *                              transaction, then is checked against the file (counts, stock, dues,
 *                              cash, P&L). Any difference rolls it all back. dryRun=true only reports.
 *                              → { ok, dryRun, rows, checks, differences, ms }
 *                              A restore that would empty the books, or remove more than half of
 *                              the records, answers 409 CONFIRM_REQUIRED unless &confirm=replace.
 *                              Every real restore first keeps the current books (BooksDoc), so:
 * GET  /api/v1/books/restore/last   Superadmin: { saved, savedAt, version, records } – the kept copy
 * POST /api/v1/books/restore/undo   Superadmin: put the kept copy back (it keeps the current one first)
 */
@Controller()
export class BooksController {
  constructor(
    private readonly books: BooksService,
    private readonly restorer: BooksRestoreService,
  ) {}

  @SuperadminOnly()
  @LongRunning(200_000)
  @Post('books/restore')
  @HttpCode(200)
  restore(
    @Ctx() who: AuthUser,
    @Body() body: unknown,
    @Query({ schema: z.object({ dryRun: z.enum(['true', 'false']).default('false'), confirm: z.literal('replace').optional() }) }) q: { dryRun: 'true' | 'false'; confirm?: 'replace' },
  ) {
    return this.restorer.restore(who, body, q.dryRun === 'true', q.confirm === 'replace');
  }

  @SuperadminOnly()
  @Get('books/restore/last')
  lastCopy() {
    return this.restorer.lastCopy();
  }

  @SuperadminOnly()
  @LongRunning(200_000)
  @Post('books/restore/undo')
  @HttpCode(200)
  undo(@Ctx() who: AuthUser) {
    return this.restorer.undo(who);
  }

  @Get('export/books')
  @Header('Cache-Control', 'no-store')
  async export(@Ctx() who: AuthUser, @Res() res: Response) {
    requireAdmin(who);
    const db = await this.books.get();
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="books-${todayISO()}.json"`);
    res.send(JSON.stringify(db));
  }

  @Get('books')
  async snapshot(@Ctx() who: AuthUser, @Query({ schema: z.object({ v: z.string().max(80).optional() }) }) q: { v?: string }) {
    const version = await this.books.version();
    if (q.v && q.v === version) return { same: true, version };
    return this.books.forUser(who);
  }

  @Get('books/version')
  async version() {
    return { version: await this.books.version() };
  }
}
