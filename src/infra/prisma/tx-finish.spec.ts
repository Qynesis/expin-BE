import { describe, expect, it, vi } from 'vitest';
import { deferAudit, deferBump, finishSql, flushFinish, openFinish } from './tx-finish.js';
import type { Tx } from './prisma.service.js';

const row = { actorType: 'user', actorId: 'u1', action: 'factory.created', target: 'factory:1', detail: {}, ip: '', requestId: 'r' };

describe('tx-finish', () => {
  it('without an open transaction the helpers say "write it now"', () => {
    const tx = {} as Tx;
    expect(deferBump(tx)).toBe(false);
    expect(deferAudit(tx, row)).toBe(false);
  });

  it('nothing held → no statement', async () => {
    const exec = vi.fn();
    const tx = { $executeRaw: exec } as unknown as Tx;
    openFinish(tx);
    await flushFinish(tx);
    expect(exec).not.toHaveBeenCalled();
  });

  it('bump and audits go out as ONE statement, once', async () => {
    const exec = vi.fn().mockResolvedValue(1);
    const tx = { $executeRaw: exec } as unknown as Tx;
    openFinish(tx);
    expect(deferBump(tx)).toBe(true);
    expect(deferAudit(tx, row)).toBe(true);
    expect(deferAudit(tx, { ...row, action: 'x' })).toBe(true);
    await flushFinish(tx);
    expect(exec).toHaveBeenCalledTimes(1);
    const sql = exec.mock.calls[0][0] as { sql: string; values: unknown[] };
    expect(sql.sql).toMatch(/^WITH bump AS \(UPDATE "Company"/);
    expect(sql.sql).toContain('INSERT INTO "AuditLog"');
    expect(JSON.parse(sql.values[0] as string)).toHaveLength(2);
    await flushFinish(tx); // already flushed: nothing more
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('only a bump / only audits', () => {
    expect(finishSql({ bump: true, audits: [] })?.sql).toMatch(/^UPDATE "Company"/);
    expect(finishSql({ bump: false, audits: [row] })?.sql).toMatch(/^\s*INSERT INTO "AuditLog"/);
    expect(finishSql({ bump: false, audits: [] })).toBeNull();
  });
});
