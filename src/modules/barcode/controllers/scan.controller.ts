import { Body, Controller, Get, HttpCode, Post, Query } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { AuthUser } from '../../auth/types/auth-context.js';
import { Ctx } from '../../auth/decorators/auth.decorators.js';
import { ScanLogQuery, ScanSchema, type ScanDto, type ScanLogQueryDto } from '../dto/scan.dto.js';
import { ScanService } from '../services/scan.service.js';

/**
 * POST /api/v1/scan    { mode, text, ref?, counted? } → { ok, message, product, qty, carton, left }
 * GET  /api/v1/scans   the scan log ?mode&ref
 */
@Controller()
export class ScanController {
  constructor(private readonly scans: ScanService) {}

  /** Scanners fire fast: a desk may scan a few cartons a second. */
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  @Post('scan')
  @HttpCode(200)
  scan(@Ctx() who: AuthUser, @Body({ schema: ScanSchema }) dto: ScanDto) {
    return this.scans.scan(who, dto);
  }

  @Get('scans')
  log(@Ctx() who: AuthUser, @Query({ schema: ScanLogQuery }) q: ScanLogQueryDto) {
    return this.scans.log(who, q);
  }
}
