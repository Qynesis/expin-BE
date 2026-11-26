import type { INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Logger } from 'nestjs-pino';
import { AppModule, OBSERVE_ENABLED, ObserveInstrument } from '../../app.module.js';
import type { Env } from '../config/env.js';
import { registerProcessHandlers } from './process-handlers.js';
import { applySecurity } from './security.js';

/** listen() failed because another process took the port first. main() then tries the next one. */
export class PortInUseError extends Error {
  constructor(readonly port: number) {
    super(`Port ${port} is already in use`);
  }
}

/**
 * Builds, hardens and starts one HTTP server (one worker). Order matters:
 *   1. create the app with logs buffered, so nothing is lost before the logger is ready
 *   2. crash handlers – from here on every uncaught error is logged and ends the process cleanly
 *   3. security (helmet, CORS, body limits …) BEFORE any route can run
 *   4. graceful shutdown: SIGTERM/SIGINT finish in-flight requests, then close the database
 *   5. listen; if it fails, close everything so the process can retry or exit cleanly
 *   6. server timeouts against slow clients (slowloris) and stale load-balancer sockets
 */
export async function startHttpServer(env: Env, port: number): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    ...(OBSERVE_ENABLED ? { instrument: ObserveInstrument } : {}),
    bufferLogs: true,
    bodyParser: false, // re-registered with size limits in applySecurity()
    abortOnError: false, // a startup error is thrown to main(), which logs it and exits cleanly
  });

  const logger = app.get(Logger);
  app.useLogger(logger);
  registerProcessHandlers(
    { fatal: (obj, msg) => logger.fatal(obj, msg), warn: (obj, msg) => logger.warn(obj, msg) },
    () => app.close(),
  );

  applySecurity(app, env);
  // routes follow docs/backend/03: /api/... and /api/v1/... (the version is in the controller path)
  app.setGlobalPrefix(env.API_PREFIX);
  app.enableShutdownHooks();

  try {
    await app.listen(port, env.HOST);
  } catch (err) {
    await closeQuietly(app);
    if ((err as NodeJS.ErrnoException).code === 'EADDRINUSE') throw new PortInUseError(port);
    throw err;
  }

  const server = app.getHttpServer();
  server.keepAliveTimeout = 65_000; // longer than the load balancer's idle timeout (AWS ALB: 60 s)
  server.headersTimeout = 66_000; // a client must send its headers within this
  server.requestTimeout = env.REQUEST_TIMEOUT_MS + 5_000; // and the whole request within this
  server.maxHeadersCount = 100;

  const host = env.HOST === '0.0.0.0' || env.HOST === '::' ? 'localhost' : env.HOST;
  logger.log(`Ready: http://${host}:${port}/${env.API_PREFIX} · ${env.NODE_ENV} · mail: ${env.MAIL_DRIVER} · files: ${env.STORAGE_DRIVER}`, 'Bootstrap');
}

async function closeQuietly(app: INestApplication): Promise<void> {
  try {
    await app.close();
  } catch {
    // already failing – the original error is the one that matters
  }
}
