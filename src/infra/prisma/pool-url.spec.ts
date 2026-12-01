import { isPooledHost, withPoolSettings } from './pool-url.js';

const NEON_POOLED = 'postgresql://u:p@ep-red-paper-1234-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require&channel_binding=require';
const NEON_DIRECT = 'postgresql://u:p@ep-red-paper-1234.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require';

describe('withPoolSettings', () => {
  it('adds pool size, wait time and connect timeout', () => {
    const u = new URL(withPoolSettings('postgresql://exin:exin@db:5432/exin?schema=public', 10));
    expect(u.searchParams.get('connection_limit')).toBe('10');
    expect(u.searchParams.get('pool_timeout')).toBe('10');
    expect(u.searchParams.get('connect_timeout')).toBe('15');
    expect(u.searchParams.get('schema')).toBe('public');
    expect(u.searchParams.has('pgbouncer')).toBe(false);
  });

  it('Neon pooled address: keeps prepared statements (no pgbouncer flag) unless asked', () => {
    expect(new URL(withPoolSettings(NEON_POOLED, 5)).searchParams.has('pgbouncer')).toBe(false);
    expect(new URL(withPoolSettings(NEON_POOLED, 5, true)).searchParams.get('pgbouncer')).toBe('true');
    expect(new URL(withPoolSettings(NEON_DIRECT, 5, true)).searchParams.has('pgbouncer')).toBe(false);
  });

  it('Neon pooled address: keeps sslmode and channel binding', () => {
    const u = new URL(withPoolSettings(NEON_POOLED, 5));
    expect(u.searchParams.get('sslmode')).toBe('require');
    expect(u.searchParams.get('channel_binding')).toBe('require');
    expect(u.searchParams.get('connection_limit')).toBe('5');
  });

  it('Neon direct address: no pgbouncer flag', () => {
    expect(new URL(withPoolSettings(NEON_DIRECT, 5)).searchParams.has('pgbouncer')).toBe(false);
  });

  it('keeps settings already in the URL', () => {
    const u = new URL(withPoolSettings('postgresql://h/db?connection_limit=3&pool_timeout=30&connect_timeout=5', 10));
    expect(u.searchParams.get('connection_limit')).toBe('3');
    expect(u.searchParams.get('pool_timeout')).toBe('30');
    expect(u.searchParams.get('connect_timeout')).toBe('5');
  });

  it('never changes the password or host', () => {
    const u = new URL(withPoolSettings(NEON_POOLED, 5));
    expect(u.password).toBe('p');
    expect(u.hostname).toBe('ep-red-paper-1234-pooler.c-9.us-east-2.aws.neon.tech');
  });

  it('leaves an unreadable URL alone', () => {
    expect(withPoolSettings('not a url', 10)).toBe('not a url');
  });

  it('recognises pooled hosts', () => {
    expect(isPooledHost('ep-x-pooler.c-9.us-east-2.aws.neon.tech')).toBe(true);
    expect(isPooledHost('ep-x.c-9.us-east-2.aws.neon.tech')).toBe(false);
    expect(isPooledHost('localhost')).toBe(false);
  });
});
