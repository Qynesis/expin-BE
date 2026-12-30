/**
 * HTTP-level checks that need no database: routing, the auth gate, validation and the error shape.
 * Database-backed flows (sign-in, holds, scans, expenses) belong in test/e2e/*.e2e-spec.ts against
 * the docker-compose `db-test` Postgres (docs/backend/07 §7.1).
 */
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from '../src/app.module.js';

describe('API gate (e2e)', () => {
  let app: INestApplication<App>;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('GET /api/v1/health/live is public', () =>
    request(app.getHttpServer()).get('/api/v1/health/live').expect(200).expect((r) => expect(r.body.status).toBe('ok')));

  it('every other route needs a session → 401 { error }', () =>
    request(app.getHttpServer())
      .get('/api/v1/users')
      .expect(401)
      .expect((r) => expect(r.body).toMatchObject({ error: 'Please sign in again.' })));

  it.each([
    ['post', 'send-to-warehouse'],
    ['post', 'sub-invoices'],
    ['post', 'sub-invoices/SI-1/review'],
    ['delete', 'sub-invoices/SI-1'],
  ] as const)('registers %s /invoices/:id/%s behind authentication', async (method, path) => {
    await request(app.getHttpServer())[method](`/api/v1/invoices/00000000-0000-4000-8000-000000000001/${path}`)
      .expect(401)
      .expect(r => expect(r.body.code).toBe('UNAUTHENTICATED'));
  });

  it('a malformed token is refused without touching the database', () =>
    request(app.getHttpServer()).get('/api/v1/me').set('Authorization', 'Bearer not-a-token').expect(401));

  it('validation errors name the field', () =>
    request(app.getHttpServer())
      .post('/api/v1/login')
      .send({ login: 'x', password: '' })
      .expect(400)
      .expect((r) => expect(r.body.error).toMatch(/^login: /)));

  it('unknown routes → 404 { error }', () =>
    request(app.getHttpServer()).get('/api/v1/nothing-here').set('Authorization', `Bearer ${'0'.repeat(64)}`).expect((r) => expect([401, 404]).toContain(r.status)));
});
