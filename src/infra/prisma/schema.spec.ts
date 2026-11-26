import { readFileSync } from 'node:fs';

/**
 * Guards the datasource block. Editor tools written for Prisma 7 keep offering to "move the URLs
 * to prisma.config.ts" – with Prisma 6 (this project) that breaks migrate, generate and validate.
 */
describe('prisma/schema.prisma', () => {
  const schema = readFileSync('prisma/schema.prisma', 'utf8');
  const datasource = /datasource db \{([^}]*)\}/.exec(schema)?.[1] ?? '';

  it('keeps the connection URLs in the datasource block (Prisma 6)', () => {
    expect(datasource).toMatch(/^\s*url\s*=\s*env\("DATABASE_URL"\)/m);
    expect(datasource).toMatch(/^\s*directUrl\s*=\s*env\("DIRECT_URL"\)/m);
  });

  it('uses the Prisma 6 client generator', () => {
    expect(schema).toMatch(/provider\s*=\s*"prisma-client-js"/);
  });
});
