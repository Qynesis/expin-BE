import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { z } from 'zod';

/** The local docker-compose database. Production refuses to start with it. */
const DEV_DATABASE_URL = 'postgresql://exin:exin@localhost:5432/exin?schema=public';
/** Development only. Production refuses to start with it. */
const DEV_AUTH_CODE_SECRET = 'development-only-auth-code-secret-change-me';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1');

/**
 * Single source of truth for runtime configuration.
 * Validated once at startup – the process refuses to boot on bad config.
 */
export const envSchema = z.object({
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  /** How many ports after PORT to try when PORT is already in use. */
  PORT_SCAN_RANGE: z.coerce.number().int().min(0).max(1000).default(20),

  /** Number of worker processes. 0 = one per CPU core. 1 = no clustering. */
  CLUSTER_WORKERS: z.coerce.number().int().min(0).default(0),
  /** Max worker restarts allowed inside RESTART_WINDOW_MS before the primary gives up. */
  MAX_RESTARTS: z.coerce.number().int().min(1).default(10),
  RESTART_WINDOW_MS: z.coerce.number().int().min(1000).default(60_000),
  SHUTDOWN_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),

  /** Every route is under this: /api/v1/login, /api/v1/users … */
  API_PREFIX: z.string().regex(/^[a-z0-9/-]+$/).default('api/v1'),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  TRUST_PROXY: bool.default(false),
  /** JSON body limit for normal routes (docs 05 §5.7: 2 MB). */
  BODY_LIMIT: z.string().default('2mb'),
  /** JSON body limit for POST /api/v1/files only (a 3 MB file is ~4 MB as base64). */
  FILES_BODY_LIMIT: z.string().default('5mb'),
  /** POST /books/restore takes a whole backup file */
  RESTORE_BODY_LIMIT: z.string().default('30mb'),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(100).default(30_000),

  /** docs 05 §5.2: 300 requests per minute per IP. */
  THROTTLE_TTL_MS: z.coerce.number().int().min(1).default(60_000),
  THROTTLE_LIMIT: z.coerce.number().int().min(1).default(300),

  // ------------------------------------------------------------------ database
  /** The app's connection. On Neon: the POOLED address (host contains "-pooler"). */
  DATABASE_URL: z.string().min(1).default(DEV_DATABASE_URL),
  /** Migrations only (read by the Prisma CLI). On Neon: the direct address, without "-pooler". */
  DIRECT_URL: z.string().min(1).optional(),
  /** Longest a command's transaction may run. */
  DB_TX_TIMEOUT_MS: z.coerce.number().int().min(1000).default(10_000),
  /**
   * Connections per worker process. Total = workers × this; keep it under Postgres max_connections
   * (100 by default) with room for migrations and admin tools. Ignored if DATABASE_URL sets connection_limit.
   */
  DB_POOL_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  /** Old-PgBouncer compatibility (pool-url.ts). Off: Neon's pooler keeps prepared statements, ~5× fewer round trips. */
  DB_PGBOUNCER_MODE: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((v) => v === 'true' || v === '1'),
  /** Queries slower than this are logged as warnings (without their values) so they can be indexed. */
  DB_SLOW_QUERY_MS: z.coerce.number().int().min(10).default(1_500),

  // ------------------------------------------------------------------ company and Superadmin
  /** Name of the company row created on first start (changed later in the app). */
  COMPANY_NAME: z.string().trim().min(1).max(200).default('Star Bangla Trading'),
  /**
   * The ONE Superadmin, created on first start if none exists yet (src/modules/setup).
   * An existing Superadmin is never changed from here – use `npm run setup -- --reset-password`.
   */
  SUPERADMIN_NAME: z.string().trim().min(1).max(200).default('Superadmin'),
  SUPERADMIN_EMAIL: z.email('SUPERADMIN_EMAIL is not a valid email').optional(),
  SUPERADMIN_PHONE: z.string().optional(),
  SUPERADMIN_PASSWORD: z.string().min(8, 'SUPERADMIN_PASSWORD must have at least 8 characters').max(128).optional(),

  // ------------------------------------------------------------------ sign-in
  SESSION_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  /** How long a checked sign-in is remembered in memory (auth-cache.ts). 0 = check the database on every request. */
  AUTH_CACHE_TTL_MS: z.coerce.number().int().min(0).max(60_000).default(15_000),
  /** Wrong passwords in a row before the account locks for LOGIN_LOCK_MINUTES. */
  LOGIN_MAX_FAILS: z.coerce.number().int().min(3).default(8),
  LOGIN_LOCK_MINUTES: z.coerce.number().int().min(1).default(10),

  // ------------------------------------------------------------------ file storage
  /** local = files on this server's disk (development); cloudinary = Cloudinary (production). */
  STORAGE_DRIVER: z.enum(['cloudinary', 'local']).default('local'),
  STORAGE_LOCAL_DIR: z.string().default('storage'),
  /** Cloudinary → Settings → API Keys. The API secret never leaves the server. */
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
  /** Every file goes under this folder: exin/files/2026/11/<id> */
  CLOUDINARY_FOLDER: z.string().regex(/^[A-Za-z0-9_/-]*$/).default('exin'),
  /** docs 04 §4.19: PDFs up to 3 MB (photos are shrunk in the browser first). */
  FILE_MAX_BYTES: z.coerce.number().int().min(1024).default(3 * 1024 * 1024),

  // ------------------------------------------------------------------ email (src/modules/email)
  /**
   * Sent with nodemailer.
   *   log   development: emails (and verification codes) are written to the log, nothing is sent
   *   file  development: each email is saved as an .eml file in MAIL_DIR (open it in any mail app)
   *   smtp  any SMTP server – Gmail, Brevo, Mailgun, Amazon SES SMTP, Resend (smtp.resend.com)
   */
  MAIL_DRIVER: z.enum(['log', 'file', 'smtp']).default('log'),
  /** Sender shown to people, e.g. "Star Bangla Trading <no-reply@starbangla.com>". */
  MAIL_FROM: z.string().trim().min(3).default('Star Bangla Trading <no-reply@localhost>'),
  MAIL_REPLY_TO: z.email('MAIL_REPLY_TO is not a valid email').optional(),
  MAIL_DIR: z.string().default('var/mail'),
  SMTP_HOST: z.string().optional(),
  /** 587 = STARTTLS (Gmail, most providers), 465 = TLS from the start (set SMTP_SECURE=true). */
  SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().optional(),
  /** For Gmail: an App Password (Google Account → Security → App passwords), not the account password. */
  SMTP_PASS: z.string().optional(),
  /** The app's address, used for "Sign in" links in emails, e.g. https://app.starbangla.com. */
  APP_URL: z.url('APP_URL must be a full address like https://app.example.com').optional(),
  /**
   * How often the sender looks for queued emails. Emails people wait for (codes) are sent at once
   * anyway (kick), so this only paces the rest. Long enough to let Neon's compute sleep when idle.
   */
  EMAIL_POLL_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Tries before an email is marked failed (an admin can retry it). */
  EMAIL_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(6),
  /** Sent emails are deleted from the log after this many days. */
  EMAIL_KEEP_DAYS: z.coerce.number().int().min(1).default(90),

  // ------------------------------------------------------------------ forgot password (src/modules/password)
  /**
   * Key for hashing emailed verification codes (HMAC). At least 32 random characters, the same on
   * every server. Make one with:  node -e "console.log(require('crypto').randomBytes(32).toString('base64url'))"
   */
  AUTH_CODE_SECRET: z.string().min(32, 'AUTH_CODE_SECRET must be at least 32 characters').default(DEV_AUTH_CODE_SECRET),
  /** How long an emailed code works. */
  RESET_CODE_MINUTES: z.coerce.number().int().min(3).max(60).default(10),
  /** Wrong tries before a code stops working. */
  RESET_CODE_MAX_ATTEMPTS: z.coerce.number().int().min(3).max(10).default(5),

  /** What the LOG FILES keep. 'debug' adds the reason of every refused request. */
  /** NestJS Observe key pair (`npx @nestjs/observe link`). Observe is off without both. */
  OBSERVE_APP_KEY: z.string().optional(),

  // ---------------------------------------------------------------- courier, WhatsApp/SMS, assistant
  /**
   * 32 random bytes, base64 (`openssl rand -base64 32`): encrypts courier and messaging keys saved
   * by admins (AES-256-GCM, docs 05 §5.6). Required in production; development derives one from
   * AUTH_CODE_SECRET. SECRETS_KEY_OLD: the previous key while rotating (read with either, saved with the new).
   */
  SECRETS_KEY: z.string().optional(),
  SECRETS_KEY_OLD: z.string().optional(),
  /** Server-wide courier keys win over keys saved in the app (same names as exin-app's .env). */
  STEADFAST_API_KEY: z.string().optional(),
  STEADFAST_SECRET_KEY: z.string().optional(),
  STEADFAST_BASE_URL: z.string().optional(),
  PATHAO_CLIENT_ID: z.string().optional(),
  PATHAO_CLIENT_SECRET: z.string().optional(),
  PATHAO_USERNAME: z.string().optional(),
  PATHAO_PASSWORD: z.string().optional(),
  PATHAO_STORE_ID: z.string().optional(),
  PATHAO_BASE_URL: z.string().optional(),
  REDX_TOKEN: z.string().optional(),
  REDX_BASE_URL: z.string().optional(),
  WHATSAPP_TOKEN: z.string().optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().optional(),
  WHATSAPP_TEMPLATE: z.string().optional(),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().optional(),
  /** Webhooks (docs 06 §6.3–6.4). Unset → that webhook answers 404. */
  WHATSAPP_APP_SECRET: z.string().min(16).optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().min(16).optional(),
  /** The secret part of the courier webhook URL: /hooks/courier/<provider>/<key>. At least 32 random characters. */
  COURIER_WEBHOOK_KEY: z.string().min(32).optional(),
  /**
   * Background jobs (docs 06 §6.7, jobs.service.ts): courier polling every 30 min, the stock check
   * at 02:00 and session clean-up at 02:30 (Asia/Dhaka). Off by default so a dev machine never calls
   * couriers on its own; turn on where exactly one deployment should run them (cluster-safe anyway).
   */
  JOBS_ENABLED: z.enum(['true', 'false', '1', '0']).default('false').transform((v) => v === 'true' || v === '1'),
  /**
   * The daily due reminders at 10:00 from the server, so they go out even when nobody signs in.
   * Separate switch: they send real WhatsApp/SMS. The app's own once-a-day run (AutoReminders) sees
   * lastReminderRun and does not send them twice.
   */
  JOB_REMINDERS: z.enum(['true', 'false', '1', '0']).default('false').transform((v) => v === 'true' || v === '1'),
  SMS_API_KEY: z.string().optional(),
  SMS_SENDER_ID: z.string().optional(),
  SMS_GATEWAY: z.string().optional(),
  /** Turns on Claude for the "Ask" assistant; without it the built-in answerer replies. */
  ANTHROPIC_API_KEY: z.string().optional(),
  ASSISTANT_MODEL: z.string().default('claude-opus-5-5'),
  OBSERVE_APP_SECRET: z.string().optional(),

  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  /** What the CONSOLE shows – kept short: one line per request, start-up, warnings, errors. */
  LOG_CONSOLE_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),
  LOG_DIR: z.string().default('logs'),
  LOG_TO_FILE: bool.default(true),
  LOG_PRETTY: bool.optional(),
  LOG_RETENTION_FILES: z.coerce.number().int().min(1).default(14),
  LOG_MAX_FILE_SIZE: z.string().default('20m'),
})
  .superRefine((env, ctx) => {
    if (env.MAIL_DRIVER === 'smtp') {
      for (const key of ['SMTP_HOST', 'SMTP_USER', 'SMTP_PASS'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when MAIL_DRIVER=smtp` });
      }
    }
    if (env.STORAGE_DRIVER === 'cloudinary') {
      for (const key of ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `${key} is required when STORAGE_DRIVER=cloudinary` });
      }
    }
    for (const key of ['SECRETS_KEY', 'SECRETS_KEY_OLD'] as const) {
      if (env[key] && Buffer.from(env[key], 'base64').length !== 32) ctx.addIssue({ code: 'custom', path: [key], message: `${key} must be 32 bytes in base64 (openssl rand -base64 32)` });
    }
    if (env.SUPERADMIN_PASSWORD && !env.SUPERADMIN_EMAIL && !env.SUPERADMIN_PHONE) {
      ctx.addIssue({ code: 'custom', path: ['SUPERADMIN_EMAIL'], message: 'Set SUPERADMIN_EMAIL and/or SUPERADMIN_PHONE to go with SUPERADMIN_PASSWORD' });
    }
    if (env.NODE_ENV === 'production') {
      if (env.DIRECT_URL && /-pooler[.-]/.test(env.DIRECT_URL)) ctx.addIssue({ code: 'custom', path: ['DIRECT_URL'], message: 'DIRECT_URL must be the direct address (without "-pooler") – migrations cannot run through the pooler' });
      if (env.DATABASE_URL === DEV_DATABASE_URL) ctx.addIssue({ code: 'custom', path: ['DATABASE_URL'], message: 'Set DATABASE_URL to the production database' });
      if (env.STORAGE_DRIVER !== 'cloudinary') ctx.addIssue({ code: 'custom', path: ['STORAGE_DRIVER'], message: 'Use STORAGE_DRIVER=cloudinary in production' });
      if (env.CORS_ORIGINS.length === 0) ctx.addIssue({ code: 'custom', path: ['CORS_ORIGINS'], message: "Set CORS_ORIGINS to the app's URL in production" });
      if (env.MAIL_DRIVER === 'log' || env.MAIL_DRIVER === 'file') {
        ctx.addIssue({ code: 'custom', path: ['MAIL_DRIVER'], message: 'Use MAIL_DRIVER=smtp in production – log/file never deliver email' });
      }
      if (env.AUTH_CODE_SECRET === DEV_AUTH_CODE_SECRET) ctx.addIssue({ code: 'custom', path: ['AUTH_CODE_SECRET'], message: 'Set AUTH_CODE_SECRET to your own random value in production' });
      if (!env.SECRETS_KEY) ctx.addIssue({ code: 'custom', path: ['SECRETS_KEY'], message: 'Set SECRETS_KEY (openssl rand -base64 32) in production – it protects saved courier and SMS keys' });
      if (/@localhost>?$/.test(env.MAIL_FROM)) ctx.addIssue({ code: 'custom', path: ['MAIL_FROM'], message: 'Set MAIL_FROM to a real sender address in production' });
    }
  });

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

export function loadEnv(): Env {
  if (cached) return cached;

  // Node >= 20.12 can read .env natively – no dotenv dependency needed.
  if (existsSync('.env')) process.loadEnvFile('.env');

  // `KEY=` (blank) means "not set": use the default instead of failing on an empty string
  const given = Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ''));
  const parsed = envSchema.safeParse(given);
  if (!parsed.success) {
    // Logger is not up yet – write straight to stderr and stop.
    console.error(
      'Invalid environment configuration:\n' +
        z.prettifyError(parsed.error),
    );
    process.exit(1);
  }
  cached = parsed.data;
  return cached;
}

export function resolveWorkerCount(env: Env): number {
  if (env.NODE_ENV !== 'production' && env.CLUSTER_WORKERS === 0) return 1;
  return env.CLUSTER_WORKERS === 0 ? availableParallelism() : env.CLUSTER_WORKERS;
}
