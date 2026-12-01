/**
 * Entry point.
 *
 *   primary process  validates settings, picks a free port, starts N workers, restarts any that
 *                    crash (with a crash-loop guard), and drains them on shutdown.
 *   worker process   starts the Nest app on the port the primary chose.
 *
 * With CLUSTER_WORKERS=1 (the default outside production) there is no primary: the app runs in
 * this process, which keeps `npm run start:dev` simple.
 *
 * Every route is under /api/v1 (API_PREFIX in .env, default "api/v1"; set in core/bootstrap/app.ts):
 *   /api/v1/login, /api/v1/users, /api/v1/products, /api/v1/health/live …
 *
 * Where each protection lives:
 *   security headers, CORS, body limits, caching     core/bootstrap/security.ts   (helmet …)
 *   rate limits, validation, timeouts, error answers  core/core.module.ts
 *   who may call which route                          modules/auth/auth.guard.ts
 *   uncaught errors and crashes                       core/bootstrap/process-handlers.ts
 *   worker restarts and graceful shutdown             core/bootstrap/cluster.ts
 *   bad settings                                      core/config/env.ts (the server refuses to start)
 */
import './core/bootstrap/timezone.js'; // first: "today" is the Dhaka day everywhere
import cluster from 'node:cluster';
import type { Logger } from 'pino';
import { PortInUseError, startHttpServer } from './core/bootstrap/app.js';
import { runPrimary } from './core/bootstrap/cluster.js';
import { findAvailablePort } from './core/bootstrap/port.js';
import { registerProcessHandlers } from './core/bootstrap/process-handlers.js';
import { loadEnv, resolveWorkerCount, type Env } from './core/config/env.js';
import { createBootLogger } from './core/logger/logger.options.js';

/** How many times a single-process server moves to the next port when one is taken at the last moment. */
const PORT_RETRIES = 3;

async function main(): Promise<void> {
  const env = loadEnv(); // exits with a clear message on bad settings

  if (cluster.isWorker) {
    // the primary checked the port is free; if it is taken now, exit and let the primary decide
    await startHttpServer(env, Number(process.env.APP_PORT));
    return;
  }

  const workers = resolveWorkerCount(env);
  const clustered = workers > 1;

  // single-process mode: the Nest logger owns the log files, so this one only prints
  const log = createBootLogger(env, { toFile: clustered });
  if (clustered) registerProcessHandlers(log);

  let port = await pickPort(env, env.PORT, log);

  if (clustered) {
    runPrimary(env, workers, port, log);
    return;
  }

  for (let attempt = 0; ; attempt++) {
    try {
      await startHttpServer(env, port);
      return;
    } catch (err) {
      if (!(err instanceof PortInUseError) || attempt >= PORT_RETRIES || env.PORT_SCAN_RANGE === 0) throw err;
      log.warn({ port }, `Port ${port} was taken while starting – trying the next free port`);
      port = await pickPort(env, port + 1, log);
    }
  }
}

async function pickPort(env: Env, from: number, log: Logger): Promise<number> {
  const range = Math.max(0, env.PORT_SCAN_RANGE - (from - env.PORT));
  const port = await findAvailablePort(from, env.HOST, range);
  if (port !== env.PORT) log.warn({ requested: env.PORT, using: port }, `Port ${env.PORT} is busy – using ${port}`);
  return port;
}

main().catch((err: unknown) => {
  // the logger may not exist yet: print a short, readable line plus the stack, then exit 1
  const message = err instanceof Error ? err.message : String(err);
  console.error(JSON.stringify({ level: 'fatal', time: new Date().toISOString(), pid: process.pid, msg: `Startup failed: ${message}` }));
  if (err instanceof Error && err.stack) console.error(err.stack);
  process.exitCode = 1;
  setTimeout(() => process.exit(1), 1_000).unref(); // let buffered logs flush
});
