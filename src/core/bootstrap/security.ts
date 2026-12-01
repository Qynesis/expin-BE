import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import express, { type NextFunction, type Request, type Response } from 'express';
import helmet from 'helmet';
import type { Env } from '../config/env.js';
import { requestIdFor } from '../logger/request-id.js';

/**
 * HTTP hardening for every request. This is a JSON API, so it sends the strictest browser policies:
 * nothing it returns should ever be rendered, framed, scripted or cached by a browser.
 *
 *   helmet            CSP default-src 'none' (+ frame-ancestors 'none'), HSTS (production),
 *                     X-Content-Type-Options nosniff, X-Frame-Options DENY, Referrer-Policy
 *                     no-referrer, Cross-Origin-Opener/Resource-Policy, X-DNS-Prefetch-Control,
 *                     X-Permitted-Cross-Domain-Policies none, Origin-Agent-Cluster
 *   Permissions-Policy  camera, microphone, geolocation, payment … all off
 *   Cache-Control     no-store on every API answer (money and personal data); a route may override it
 *   CORS              only the app's own origins (CORS_ORIGINS); production refuses to start without it
 *   body limits       2 MB JSON, 5 MB on /files, 30 MB on /books/restore, 100 KB forms – blocks large-payload attacks
 *   query parser      'simple': ?a[b]=1 stays a string, no nested objects or prototype tricks
 *   x-powered-by      off – the server does not say what it runs
 *   trust proxy       real client IPs behind a load balancer (for rate limits and logs)
 *   compression       gzip/brotli
 *
 * Rate limiting, validation, timeouts and error mapping are Nest-level and live in CoreModule.
 */
export function applySecurity(app: NestExpressApplication, env: Env): void {
  const isProd = env.NODE_ENV === 'production';

  // first of all: a request id, so every answer – even "not valid JSON" – carries one
  app.use((req: Request, res: Response, next: NextFunction) => {
    requestIdFor(req, res);
    next();
  });

  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  if (env.TRUST_PROXY) app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        useDefaults: false,
        directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"], baseUri: ["'none'"], formAction: ["'none'"] },
      },
      crossOriginEmbedderPolicy: true,
      crossOriginOpenerPolicy: { policy: 'same-origin' },
      // the app (another origin) downloads receipts with fetch(); 'same-site' allows its own domain
      crossOriginResourcePolicy: { policy: isProd ? 'same-site' : 'cross-origin' },
      frameguard: { action: 'deny' },
      referrerPolicy: { policy: 'no-referrer' },
      hsts: isProd ? { maxAge: 31_536_000, includeSubDomains: true, preload: true } : false,
    }),
  );

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'accelerometer=(), camera=(), geolocation=(), gyroscope=(), microphone=(), payment=(), usb=(), interest-cohort=()');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.enableCors({
    origin: env.CORS_ORIGINS.length > 0 ? env.CORS_ORIGINS : !isProd,
    // the session token travels in the Authorization header, never in a cookie (docs 05 §5.7)
    credentials: false,
    methods: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['x-request-id', 'retry-after'], // Retry-After: the app waits as long as the 429 says
    maxAge: 600,
  });

  // uploads (base64 JSON) get a bigger limit on their own route only; body-parser skips a body
  // that was already parsed, so the general limit below never sees these requests
  app.use(`/${env.API_PREFIX}/files`, express.json({ limit: env.FILES_BODY_LIMIT }));
  app.use(`/${env.API_PREFIX}/books/restore`, express.json({ limit: env.RESTORE_BODY_LIMIT }));
  // webhooks keep the exact bytes: WhatsApp signs the raw body (X-Hub-Signature-256)
  app.use(`/${env.API_PREFIX}/hooks`, express.json({ limit: '1mb', verify: (req, _res, buf) => ((req as { rawBody?: Buffer }).rawBody = buf) }));
  app.useBodyParser('json', { limit: env.BODY_LIMIT });
  app.useBodyParser('urlencoded', { limit: '100kb', extended: false });

  app.use(compression());
}
