import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { loadEnv } from '../../../core/config/env.js';
import { PrismaService } from '../../../infra/prisma/prisma.service.js';
import { ensureSetup } from '../domain/setup.js';

/**
 * Runs the first-start setup when the server starts. If the database is not reachable yet, it
 * logs the problem and the server keeps running (health/ready shows the database is down);
 * the next start finishes the setup.
 */
@Injectable()
export class SetupService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Setup');

  constructor(private readonly prisma: PrismaService) {}

  async onApplicationBootstrap(): Promise<void> {
    const env = loadEnv();
    try {
      const r = await ensureSetup(this.prisma, {
        companyName: env.COMPANY_NAME,
        superadmin: {
          name: env.SUPERADMIN_NAME,
          email: env.SUPERADMIN_EMAIL,
          phone: env.SUPERADMIN_PHONE,
          password: env.SUPERADMIN_PASSWORD,
        },
      });
      if (r.companyCreated) this.logger.log(`Company "${env.COMPANY_NAME}" created`);
      if (r.rolesCreated.length) this.logger.log(`Roles created: ${r.rolesCreated.join(', ')}`);
      if (r.superadmin === 'created') {
        this.logger.warn('Superadmin created from .env. Remove SUPERADMIN_PASSWORD from .env now and change the password after the first sign-in.');
      }
      if (r.superadmin === 'missing-credentials') {
        this.logger.warn('No Superadmin yet: set SUPERADMIN_EMAIL (or SUPERADMIN_PHONE) and SUPERADMIN_PASSWORD in .env and restart.');
      }
    } catch (err) {
      this.logger.error({ err }, 'First-start setup did not finish – it will run again on the next start');
    }
  }
}
