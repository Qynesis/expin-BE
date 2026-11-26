import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { envSchema } from '../../core/config/env.js';
import { isPermanentMailError, NodemailerDelivery } from './mail-delivery.js';

const mail = {
  id: '5b1f3c1e-0000-4000-8000-000000000001',
  to: { name: 'Rahim', address: 'rahim@shop.com' },
  subject: '042917 is your verification code',
  text: 'Your code: 042917',
  html: '<p>Your code: <b>042917</b></p>',
};

describe('NodemailerDelivery (real nodemailer, no network)', () => {
  it('log driver: composes the message and keeps our id as Message-ID', async () => {
    const d = new NodemailerDelivery(envSchema.parse({ MAIL_DRIVER: 'log', MAIL_FROM: 'Shop <no-reply@shop.com>' }));
    const r = await d.send(mail);
    expect(r.messageId).toBe(`<${mail.id}@exin-be>`);
    expect(r.accepted).toEqual(['rahim@shop.com']);
    await d.verify(); // no-op without SMTP
    d.close();
  });

  it('file driver: writes a real .eml with sender, recipient, subject and both parts', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'exin-mail-'));
    try {
      const d = new NodemailerDelivery(envSchema.parse({ MAIL_DRIVER: 'file', MAIL_DIR: dir, MAIL_FROM: 'Shop <no-reply@shop.com>' }));
      await d.send(mail);
      const [file] = await readdir(dir);
      const eml = await readFile(join(dir, file), 'utf8');
      expect(eml).toMatch(/^From: Shop <no-reply@shop\.com>/m);
      expect(eml).toMatch(/^To: Rahim <rahim@shop\.com>/m);
      expect(eml).toMatch(/^Subject: 042917 is your verification code/m);
      expect(eml).toContain(`Message-ID: <${mail.id}@exin-be>`);
      expect(eml).toContain('text/plain');
      expect(eml).toContain('text/html');
      d.close();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('only rejected addresses or messages are permanent failures', () => {
    expect(isPermanentMailError({ code: 'EENVELOPE' })).toBe(true);
    expect(isPermanentMailError({ permanent: true, responseCode: 550 })).toBe(true);
    expect(isPermanentMailError({ code: 'ETIMEDOUT' })).toBe(false); // try again later
    expect(isPermanentMailError({ code: 'EAUTH' })).toBe(false); // fixed by correcting .env – then retries succeed
    expect(isPermanentMailError(null)).toBe(false);
  });
});
