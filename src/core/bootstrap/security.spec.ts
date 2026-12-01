import { Body, Controller, Get, Module, Post, Query } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { envSchema } from '../config/env.js';
import { applySecurity } from './security.js';

@Controller()
class EchoController {
  @Get('api/v1/ping')
  ping(@Query() q: unknown) {
    return { q };
  }

  @Post('api/v1/echo')
  echo(@Body() body: unknown) {
    return { size: JSON.stringify(body).length };
  }

  @Post('api/v1/files')
  upload(@Body() body: unknown) {
    return { size: JSON.stringify(body).length };
  }
}

@Module({ controllers: [EchoController] })
class EchoModule {}

async function build(overrides: Record<string, string>) {
  const env = envSchema.parse({ BODY_LIMIT: '1kb', FILES_BODY_LIMIT: '4kb', CORS_ORIGINS: 'https://app.example.com', ...overrides });
  const app = await NestFactory.create<NestExpressApplication>(EchoModule, { bodyParser: false, logger: false });
  applySecurity(app, env);
  await app.init();
  return app;
}

describe('HTTP security (applySecurity)', () => {
  let app: NestExpressApplication;
  beforeAll(async () => {
    app = await build({});
  });
  afterAll(() => app.close());

  it('sends the strict browser headers on every answer', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/ping');
    expect(r.status).toBe(200);
    expect(r.headers['content-security-policy']).toContain("default-src 'none'");
    expect(r.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['x-frame-options']).toBe('DENY');
    expect(r.headers['referrer-policy']).toBe('no-referrer');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['permissions-policy']).toContain('camera=()');
    expect(r.headers['x-powered-by']).toBeUndefined();
  });

  it('allows the app origin and nobody else', async () => {
    const ok = await request(app.getHttpServer()).get('/api/v1/ping').set('Origin', 'https://app.example.com');
    expect(ok.headers['access-control-allow-origin']).toBe('https://app.example.com');
    const bad = await request(app.getHttpServer()).get('/api/v1/ping').set('Origin', 'https://evil.example');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('refuses bodies over the limit, but lets uploads be bigger', async () => {
    const big = { data: 'x'.repeat(2000) };
    expect((await request(app.getHttpServer()).post('/api/v1/echo').send(big)).status).toBe(413);
    expect((await request(app.getHttpServer()).post('/api/v1/files').send(big)).status).toBe(201);
  });

  it('never turns the query string into nested objects', async () => {
    const r = await request(app.getHttpServer()).get('/api/v1/ping?a[b]=1&__proto__[x]=1');
    expect(r.body.q).toEqual({ 'a[b]': '1', '__proto__[x]': '1' });
  });

  it('sends HSTS only in production', async () => {
    expect((await request(app.getHttpServer()).get('/api/v1/ping')).headers['strict-transport-security']).toBeUndefined();
    const prod = await build({ NODE_ENV: 'production', STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'a', CLOUDINARY_API_KEY: 'b', CLOUDINARY_API_SECRET: 'c', DATABASE_URL: 'postgresql://x', MAIL_DRIVER: 'smtp', SMTP_HOST: 'smtp.shop.com', SMTP_USER: 'u', SMTP_PASS: 'p', MAIL_FROM: 'Shop <no-reply@shop.com>', AUTH_CODE_SECRET: 'x'.repeat(40), SECRETS_KEY: Buffer.alloc(32, 7).toString('base64') });
    expect((await request(prod.getHttpServer()).get('/api/v1/ping')).headers['strict-transport-security']).toContain('max-age=31536000');
    await prod.close();
  });
});
