/**
 * Prisma CLI settings (Prisma 6.19).
 *
 * The database URLs stay in schema.prisma (`url` / `directUrl`): Prisma 6 requires them there. If
 * VS Code marks them red, run "Prisma: Pin the current workspace to Prisma 6" from the command
 * palette – that warning is a Prisma 7 rule.
 *
 * With a config file Prisma does not load .env on its own, so it is loaded here.
 */
import { existsSync } from 'node:fs';
import { defineConfig } from 'prisma/config';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // `npx prisma db seed`: the company, the roles and the Superadmin from .env (src/scripts/setup.ts)
    seed: 'npm run build --silent && node dist/scripts/setup.js',
  },
});
