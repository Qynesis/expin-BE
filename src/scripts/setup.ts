/**
 * npm run setup                       create the company, roles and the Superadmin (from .env)
 * npm run setup -- --reset-password   give the Superadmin a new password (SUPERADMIN_PASSWORD,
 *                                     or a generated one shown once); all their sessions end
 *
 * The server also runs the setup itself on every start, so this is only needed to reset the
 * Superadmin's password or to set up before the first start.
 */
import { randomBytes } from 'node:crypto';
import { PrismaClient } from '@prisma/client';
import { loadEnv } from '../core/config/env.js';
import { withPoolSettings } from '../infra/prisma/pool-url.js';
import { ensureSetup, resetSuperadminPassword } from '../modules/setup/domain/setup.js';

async function main(): Promise<void> {
  const env = loadEnv();
  // same connection settings as the server (pgbouncer mode, wake-up timeout for Neon)
  const db = new PrismaClient({ datasourceUrl: withPoolSettings(env.DATABASE_URL, 2, env.DB_PGBOUNCER_MODE) });
  try {
    if (process.argv.includes('--reset-password')) {
      const password = env.SUPERADMIN_PASSWORD ?? randomBytes(18).toString('base64url');
      await resetSuperadminPassword(db, password);
      console.log('Superadmin password reset. They are signed out everywhere.');
      if (!env.SUPERADMIN_PASSWORD) console.log(`\nNew password (shown once – keep it in a password manager):\n\n  ${password}\n`);
      return;
    }
    const r = await ensureSetup(db, {
      companyName: env.COMPANY_NAME,
      superadmin: { name: env.SUPERADMIN_NAME, email: env.SUPERADMIN_EMAIL, phone: env.SUPERADMIN_PHONE, password: env.SUPERADMIN_PASSWORD },
    });
    console.log(`Company: ${r.companyCreated ? 'created' : 'already there'}`);
    console.log(`Roles created: ${r.rolesCreated.join(', ') || 'none (already there)'}`);
    console.log(
      r.superadmin === 'created' ? `Superadmin created: ${env.SUPERADMIN_EMAIL ?? env.SUPERADMIN_PHONE}. Remove SUPERADMIN_PASSWORD from .env now.`
      : r.superadmin === 'exists' ? 'Superadmin: already there (unchanged)'
      : 'Superadmin: NOT created – set SUPERADMIN_EMAIL (or SUPERADMIN_PHONE) and SUPERADMIN_PASSWORD in .env',
    );
  } finally {
    await db.$disconnect();
  }
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
