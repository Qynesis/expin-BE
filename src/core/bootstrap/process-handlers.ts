import type { Logger } from 'pino';

interface ProcessLogger {
  fatal(obj: object, msg: string): void;
  warn(obj: object, msg: string): void;
}

let registered = false;

/**
 * Last line of defence for errors no request handler caught.
 *
 *   uncaughtException / unhandledRejection   the process may be in a broken state: log it with the
 *                                            stack, finish what can be finished (onFatal), exit 1.
 *                                            The cluster primary (or Docker's restart policy) starts
 *                                            a fresh worker – a clean restart beats a sick process.
 *   warning                                  Node warnings (leaks, deprecations) go to the logs.
 *
 * Registered once per process, even if called twice.
 */
export function registerProcessHandlers(
  logger: ProcessLogger | Logger,
  onFatal: () => Promise<void> = async () => {},
): void {
  if (registered) return;
  registered = true;
  let exiting = false;

  const die = (kind: string, err: unknown) => {
    logger.fatal({ err, kind }, `${kind} – shutting down process`);
    if (exiting) return;
    exiting = true;
    // give logs and in-flight responses a moment, but never hang
    setTimeout(() => process.exit(1), 5_000).unref();
    onFatal()
      .catch(() => undefined)
      .finally(() => process.exit(1));
  };

  process.on('uncaughtException', (err) => die('uncaughtException', err));
  process.on('unhandledRejection', (reason) => die('unhandledRejection', reason));
  process.on('warning', (w) => logger.warn({ name: w.name, message: w.message, stack: w.stack }, 'Node warning'));
}
