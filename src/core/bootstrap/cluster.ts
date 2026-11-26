import cluster, { type Worker } from 'node:cluster';
import type { Logger } from 'pino';
import type { Env } from '../config/env.js';

/**
 * Cluster primary: forks one worker per configured core. All workers share the
 * same listening socket and the OS/Node round-robins connections between them
 * (load balancing). A crashed worker is replaced automatically (fault
 * tolerance), with a crash-loop guard so a broken build doesn't spin forever.
 */
export function runPrimary(env: Env, workers: number, port: number, log: Logger): void {
  cluster.schedulingPolicy = cluster.SCHED_RR;

  const restarts: number[] = [];
  let shuttingDown = false;

  const fork = (): Worker => cluster.fork({ APP_PORT: String(port) });

  log.info({ workers, port }, `Primary ${process.pid} starting ${workers} workers`);
  for (let i = 0; i < workers; i++) fork();

  cluster.on('online', (w) => log.info({ worker: w.id, pid: w.process.pid }, 'Worker online'));

  cluster.on('exit', (worker, code, signal) => {
    if (shuttingDown) return;

    log.error({ worker: worker.id, pid: worker.process.pid, code, signal }, 'Worker died');

    const now = Date.now();
    restarts.push(now);
    while (restarts.length && now - restarts[0] > env.RESTART_WINDOW_MS) restarts.shift();

    if (restarts.length > env.MAX_RESTARTS) {
      log.fatal(
        { restarts: restarts.length, windowMs: env.RESTART_WINDOW_MS },
        'Crash loop detected – stopping primary',
      );
      void shutdown('crash-loop', 1);
      return;
    }

    // Back off a little when workers keep dying.
    const delay = Math.min(1000 * 2 ** (restarts.length - 1), 15_000);
    setTimeout(() => !shuttingDown && fork(), delay);
  });

  const shutdown = async (reason: string, exitCode = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.warn({ reason }, 'Primary shutting down – draining workers');

    const alive = Object.values(cluster.workers ?? {}).filter((w): w is Worker => !!w);
    const exits = alive.map(
      (w) => new Promise<void>((resolve) => w.once('exit', () => resolve())),
    );
    alive.forEach((w) => w.process.kill('SIGTERM'));

    const timeout = new Promise<'timeout'>((r) =>
      setTimeout(() => r('timeout'), env.SHUTDOWN_TIMEOUT_MS).unref(),
    );
    if ((await Promise.race([Promise.all(exits), timeout])) === 'timeout') {
      log.error('Workers did not exit in time – killing');
      alive.forEach((w) => w.process.kill('SIGKILL'));
    }
    log.info('Primary stopped');
    setTimeout(() => process.exit(exitCode), 200);
  };

  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
