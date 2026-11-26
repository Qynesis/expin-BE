import { Injectable } from '@nestjs/common';
import { HealthCheckService, HealthIndicatorService, MemoryHealthIndicator, PrismaHealthIndicator } from '@nestjs/terminus';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { FileStore } from '../../../infra/storage/file-store.js';

/** What "healthy" means for this server. */
@Injectable()
export class HealthService {
  constructor(
    private readonly health: HealthCheckService,
    private readonly memory: MemoryHealthIndicator,
    private readonly prismaHealth: PrismaHealthIndicator,
    private readonly indicator: HealthIndicatorService,
    private readonly prisma: PrismaService,
    private readonly store: FileStore,
  ) {}

  /** The process answers. If not, restart it. */
  live() {
    return { status: 'ok', pid: process.pid, uptime: Math.round(process.uptime()) };
  }

  /** Database, file storage and memory are fine. Send traffic only if so. */
  ready() {
    return this.health.check([
      () => this.prismaHealth.pingCheck('database', this.prisma, { timeout: 3_000 }),
      () => this.storageCheck(),
      () => this.memory.checkHeap('memory_heap', 768 * 1024 * 1024),
    ]);
  }

  private async storageCheck() {
    const check = this.indicator.check('storage');
    try {
      await this.store.ping();
      return check.up({ driver: this.store.driver });
    } catch {
      return check.down({ driver: this.store.driver });
    }
  }

  status() {
    return { ok: true, time: new Date().toISOString() };
  }
}
