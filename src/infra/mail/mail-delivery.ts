/**
 * How email leaves the server – nodemailer. MAIL_DRIVER picks the transport:
 *
 *   log   development: the email (subject, recipient, plain text – codes included) goes to the log
 *   file  development: each email is saved as an .eml file in MAIL_DIR
 *   smtp  Gmail (smtp.gmail.com:587 + an App Password), Brevo, Mailgun, SES SMTP, Resend
 *         (smtp.resend.com:465), your host's server – pooled, STARTTLS required on 587
 *
 * This file only says HOW to deliver. WHAT to send and WHEN lives in src/modules/email.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Logger } from '@nestjs/common';
import { createTransport, type NodemailerError, type SendMailOptions, type Transporter } from 'nodemailer';
import type { Env } from '../../core/config/env.js';

export interface OutgoingMail {
  /** Our outbox id – also the Message-ID, so a retried email is recognisably the same one. */
  id: string;
  to: { name?: string; address: string };
  subject: string;
  text: string;
  html: string;
}

export interface DeliveryResult {
  messageId: string;
  accepted: string[];
}

export abstract class MailDelivery {
  abstract readonly driver: Env['MAIL_DRIVER'];
  abstract send(mail: OutgoingMail): Promise<DeliveryResult>;
  /** Checks the connection and login (SMTP); a no-op for log/file. */
  abstract verify(): Promise<void>;
  abstract close(): void;
}

/** A failure that sending again will not fix: a rejected address or message (SMTP 5xx). */
export function isPermanentMailError(err: unknown): boolean {
  const e = err as Partial<NodemailerError> | null;
  return !!e && (e.permanent === true || e.code === 'EENVELOPE');
}

const messageIdOf = (id: string) => `<${id}@exin-be>`;

export class NodemailerDelivery extends MailDelivery {
  readonly driver: Env['MAIL_DRIVER'];
  private readonly logger = new Logger('Mail');
  private readonly transporter: Transporter;
  private readonly dir: string;

  constructor(env: Env) {
    super();
    this.driver = env.MAIL_DRIVER;
    this.dir = env.MAIL_DIR;
    const defaults = { from: env.MAIL_FROM, ...(env.MAIL_REPLY_TO ? { replyTo: env.MAIL_REPLY_TO } : {}) };
    switch (env.MAIL_DRIVER) {
      case 'smtp':
        this.transporter = createTransport(
          {
            pool: true,
            maxConnections: 2,
            host: env.SMTP_HOST,
            port: env.SMTP_PORT,
            secure: env.SMTP_SECURE, // true for port 465 (TLS from the first byte)
            requireTLS: !env.SMTP_SECURE, // on 587, refuse to send credentials without STARTTLS
            auth: { user: env.SMTP_USER!, pass: env.SMTP_PASS! },
            connectionTimeout: 10_000,
            greetingTimeout: 10_000,
            socketTimeout: 60_000,
          },
          defaults,
        );
        break;
      case 'file':
        this.transporter = createTransport({ streamTransport: true, buffer: true }, defaults);
        break;
      case 'log':
        this.transporter = createTransport({ jsonTransport: true }, defaults);
        break;
    }
  }

  async send(mail: OutgoingMail): Promise<DeliveryResult> {
    const options: SendMailOptions = {
      to: mail.to.name ? { name: mail.to.name, address: mail.to.address } : mail.to.address,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
      messageId: messageIdOf(mail.id),
    };
    const info = (await this.transporter.sendMail(options)) as { messageId?: string; accepted?: (string | { address: string })[]; message?: unknown };

    if (this.driver === 'file' && Buffer.isBuffer(info.message)) {
      await mkdir(this.dir, { recursive: true });
      const file = join(this.dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${mail.id}.eml`);
      await writeFile(file, info.message);
      this.logger.log(`Email saved to ${file}`);
    }
    if (this.driver === 'log') {
      // development only (production refuses MAIL_DRIVER=log). The body stays out of the console;
      // a verification code is in the subject, so it can still be tested locally.
      this.logger.log({ to: mail.to.address, subject: mail.subject }, `Email (not sent – MAIL_DRIVER=log) to ${mail.to.address}: ${mail.subject}`);
    }
    const accepted = (info.accepted ?? [mail.to.address]).map((a) => (typeof a === 'string' ? a : a.address));
    return { messageId: info.messageId ?? messageIdOf(mail.id), accepted };
  }

  async verify(): Promise<void> {
    if (this.driver === 'smtp') await this.transporter.verify();
  }

  close(): void {
    this.transporter.close();
  }
}
