import { SetupService } from '../src/modules/setup/services/setup.service.js';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/infra/prisma/prisma.service.js';
import { SessionService } from '../src/modules/auth/services/session.service.js';
import { AuditService } from '../src/infra/audit/audit.service.js';
import { EmailOutboxService } from '../src/modules/email/services/email-outbox.service.js';

describe('Administration HTTP API', () => {
  let app: INestApplication;
  const roleId = '00000000-0000-4000-8000-000000000123';
  const role = { name: 'Sales', perms: { sell: 'edit' }, see: { cost: false } };
  const user = { name: 'Sales rep', email: 'rep@example.com', password: 'test-only-password', roleId };
  const tx = {
    role: {
      create: vi.fn(({ data }) => ({ ...data, id: roleId })),
      findUnique: vi.fn(() => ({ id: roleId, name: role.name, key: 'sales' })),
    },
    user: { create: vi.fn(({ data }) => ({ id: 'rep', name: data.name, role: { id: data.roleId } })) },
    company: { update: vi.fn() },
  };

  beforeAll(async () => {
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(SetupService).useValue({})
      .overrideProvider(SessionService).useValue({
        resolve: (roleKey: string) => ({ roleKey, userId: 'owner', perms: {}, see: {} }),
      })
      .overrideProvider(PrismaService).useValue({ tx: (run: (db: typeof tx) => unknown) => run(tx) })
      .overrideProvider(AuditService).useValue({ inTx: vi.fn() })
      .overrideProvider(EmailOutboxService).useValue({ queue: vi.fn() })
      .compile();
    app = fixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });
  afterAll(async () => { await app?.close(); });

  const post = (path: string, actor = 'superadmin') =>
    request(app.getHttpServer()).post('/api/v1/' + path).auth(actor, { type: 'bearer' });

  it('creates a role and assigns its returned UUID to a new login', async () => {
    const created = await post('roles').send(role).expect(201);
    expect(created.body.id).toBe(roleId);
    const result = await post('users').send({ ...user, roleId: created.body.id }).expect(201);
    expect(result.body.role.id).toBe(roleId);
    expect(tx.user.create.mock.calls[0][0].data.createdBy).toBe('owner');
  });

  it.each(['admin', 'sales'])('rejects creation by %s', async actor => {
    await post('roles', actor).send(role).expect(403);
    await post('users', actor).send(user).expect(403);
  });

  it('rejects reserved pages, role keys and missing contact details', async () => {
    await post('roles').send({ ...role, perms: { settings: 'edit' } }).expect(400);
    await post('users').send({ ...user, roleId: 'sales' }).expect(400);
    await post('users').send({ ...user, email: '' }).expect(400);
  });
});
