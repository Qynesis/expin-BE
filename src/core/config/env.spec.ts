import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { envSchema } from './env.js';

/** Turns KEY=value text into an object, the way process.loadEnvFile() reads it. */
const read = (file: string) => parseEnv(readFileSync(file, 'utf8')) as Record<string, string>;

// empty values in the files mean "not set"
const withoutBlanks = (env: Record<string, string>) => Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));

describe('environment files', () => {
  it('.env.example is valid for development', () => {
    const r = envSchema.safeParse(withoutBlanks(read('.env.example')));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues)).toBe(true);
  });

  it.runIf(existsSync('.env'))('.env is valid', () => {
    const r = envSchema.safeParse(withoutBlanks(read('.env')));
    expect(r.success, r.success ? '' : JSON.stringify(r.error.issues)).toBe(true);
  });
});

describe('env rules', () => {
  it('Cloudinary needs its cloud name, API key and API secret', () => {
    const r = envSchema.safeParse({ STORAGE_DRIVER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'shop' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']));
    expect(envSchema.safeParse({ STORAGE_DRIVER: 'r2' }).success).toBe(false); // R2 is gone
  });

  it('production refuses local storage and an empty CORS list', () => {
    const r = envSchema.safeParse({ NODE_ENV: 'production', DATABASE_URL: 'postgresql://x' });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['STORAGE_DRIVER', 'CORS_ORIGINS']));
    // and the local development database
    const dev = envSchema.safeParse({ NODE_ENV: 'production' });
    expect(dev.error?.issues.map((i) => i.path[0])).toContain('DATABASE_URL');
  });

  it('email: SMTP needs host, user and password; Resend needs a key', () => {
    const smtp = envSchema.safeParse({ MAIL_DRIVER: 'smtp', SMTP_HOST: 'smtp.gmail.com' });
    expect(smtp.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['SMTP_USER', 'SMTP_PASS']));
    expect(envSchema.safeParse({ MAIL_DRIVER: 'smtp', SMTP_HOST: 'h', SMTP_USER: 'u', SMTP_PASS: 'p' }).success).toBe(true);
    expect(envSchema.safeParse({ MAIL_DRIVER: 'resend' }).success).toBe(false); // Resend goes through MAIL_DRIVER=smtp
  });

  it('production refuses email that never leaves the server', () => {
    const r = envSchema.safeParse({ NODE_ENV: 'production', MAIL_DRIVER: 'log' });
    expect(r.error?.issues.map((i) => i.path[0])).toEqual(expect.arrayContaining(['MAIL_DRIVER', 'MAIL_FROM', 'AUTH_CODE_SECRET', 'SECRETS_KEY']));
  });

  it('numbers and booleans are read from text', () => {
    const r = envSchema.parse({ PORT: '4000', TRUST_PROXY: 'true', CORS_ORIGINS: 'https://a.com, https://b.com' });
    expect(r.PORT).toBe(4000);
    expect(r.TRUST_PROXY).toBe(true);
    expect(r.CORS_ORIGINS).toEqual(['https://a.com', 'https://b.com']);
  });
});
