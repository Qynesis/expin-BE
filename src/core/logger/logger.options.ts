import cluster from 'node:cluster';
import { join, resolve } from 'node:path';
import pino, { type LoggerOptions, type TransportTargetOptions } from 'pino';
import type { Env } from '../config/env.js';

/** Fields kept out of the console (they stay in the log files). */
const CONSOLE_HIDDEN = 'pid,hostname,proc,env,context,req,res,responseTime,requestId,query,durationMs';

const ORDER = ['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'] as const;
const moreDetailed = (a: (typeof ORDER)[number], b: (typeof ORDER)[number]) => (ORDER.indexOf(a) <= ORDER.indexOf(b) ? a : b);

/** Nest's start-up chatter: one line per module and per route. Dropped everywhere. */
const NOISY_CONTEXTS = new Set(['InstanceLoader', 'RoutesResolver', 'RouterExplorer', 'NestFactory', 'NestApplication']);

/** Fields that must never reach a log file. */
export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'req.headers["x-api-key"]',
  'res.headers["set-cookie"]',
  '*.password',
  '*.token',
  '*.accessToken',
  '*.refreshToken',
];

function processTag(): string {
  return cluster.isPrimary ? 'primary' : `w${cluster.worker?.id ?? 0}`;
}

/**
 * Builds pino transports:
 *  - stdout (pretty in dev, JSON in prod – for Docker/K8s log collectors)
 *  - logs/app-<proc>.<date>.<n>.log    – everything at LOG_LEVEL and above
 *  - logs/error-<proc>.<date>.<n>.log  – errors only, for quick triage
 * Each process writes its own files so rotation never races between workers.
 */
export function buildTransport(env: Env): pino.TransportMultiOptions {
  const pretty = env.LOG_PRETTY ?? env.NODE_ENV !== 'production';
  const tag = processTag();
  const dir = resolve(env.LOG_DIR);

  const targets: TransportTargetOptions[] = [
    pretty
      ? {
          target: 'pino-pretty',
          level: env.LOG_CONSOLE_LEVEL,
          // the console stays short: time, level, one sentence. Details (request ids, objects,
          // SQL) go only to the log files; errors still show their stack here.
          options: {
            colorize: true,
            translateTime: 'SYS:HH:MM:ss',
            ignore: CONSOLE_HIDDEN,
            hideObject: true,
          },
        }
      : { target: 'pino/file', level: env.LOG_CONSOLE_LEVEL, options: { destination: 1 } },
  ];

  if (env.LOG_TO_FILE) {
    const roll = (name: string) => ({
      file: join(dir, `${name}-${tag}`),
      extension: '.log',
      frequency: 'daily',
      dateFormat: 'yyyy-MM-dd',
      size: env.LOG_MAX_FILE_SIZE,
      mkdir: true,
      limit: { count: env.LOG_RETENTION_FILES },
    });
    targets.push(
      { target: 'pino-roll', level: env.LOG_LEVEL, options: roll('app') },
      { target: 'pino-roll', level: 'error', options: roll('error') },
    );
  }

  return { targets };
}

export function buildLoggerOptions(env: Env): LoggerOptions {
  return {
    // the more detailed of the two; each target then keeps only its own level
    level: moreDetailed(env.LOG_LEVEL, env.LOG_CONSOLE_LEVEL),
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    base: { pid: process.pid, proc: processTag(), env: env.NODE_ENV },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: pino.stdSerializers.err },
    hooks: {
      logMethod(args, method) {
        const first: unknown = args[0];
        if (first && typeof first === 'object' && NOISY_CONTEXTS.has(String((first as { context?: unknown }).context))) return;
        method.apply(this, args);
      },
    },
    transport: buildTransport(env),
  };
}

/** Plain logger for code that runs outside Nest (cluster primary, crash handlers). */
export function createBootLogger(env: Env, opts: { toFile: boolean }): pino.Logger {
  return pino(buildLoggerOptions({ ...env, LOG_TO_FILE: env.LOG_TO_FILE && opts.toFile }));
}
