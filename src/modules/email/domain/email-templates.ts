/**
 * Every email the system sends: subject, plain text and HTML. Pure functions, tested in
 * email-templates.spec.ts.
 *
 * Rules:
 *   - every value is HTML-escaped (a name like "<script>" shows as text, never runs);
 *   - an email NEVER contains a password, token or code – admins hand passwords over themselves;
 *   - security notices say what happened and what to do if it wasn't expected.
 *
 * Adding an email = one entry in TEMPLATES, then queue it with EmailOutboxService.queue().
 */

export interface TemplateContext {
  company: string;
  /** The app's address for "Sign in" links (APP_URL); links are left out without it. */
  appUrl?: string;
}

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (value: string | number | null | undefined): string =>
  (value == null ? '' : String(value)).replace(/[&<>"']/g, (c) => ESCAPES[c]);

/** One paragraph per line of text. */
const paragraphs = (lines: string[]) =>
  lines.map((l) => `<p style="margin:0 0 14px;line-height:1.55">${escapeHtml(l)}</p>`).join('');

/** The same simple, mobile-friendly frame around every email (inline styles: mail apps drop <style>). */
function layout(ctx: TemplateContext, title: string, lines: string[], action?: { label: string; url: string }): string {
  const button = action
    ? `<p style="margin:22px 0"><a href="${escapeHtml(action.url)}" style="background:#0f766e;color:#ffffff;padding:11px 20px;border-radius:6px;text-decoration:none;display:inline-block;font-weight:600">${escapeHtml(action.label)}</a></p>`
    : '';
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f5f7">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f5f7;padding:24px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:8px;font-family:Arial,Helvetica,sans-serif;color:#1f2933;font-size:15px">
<tr><td style="padding:22px 26px;border-bottom:1px solid #e5e7eb;font-weight:700;font-size:16px">${escapeHtml(ctx.company)}</td></tr>
<tr><td style="padding:24px 26px"><h1 style="font-size:19px;margin:0 0 16px">${escapeHtml(title)}</h1>${paragraphs(lines)}${button}</td></tr>
<tr><td style="padding:14px 26px;border-top:1px solid #e5e7eb;color:#6b7280;font-size:12px">This is an automatic message from ${escapeHtml(ctx.company)}. Please do not reply with passwords or other secrets.</td></tr>
</table></td></tr></table></body></html>`;
}

/** The plain-text part (spam filters and some readers want one): heading, lines, link, sign-off. */
const text = (ctx: TemplateContext, title: string, lines: string[], action?: { label: string; url: string }) =>
  [title, '', ...lines, ...(action ? ['', `${action.label}: ${action.url}`] : []), '', `— ${ctx.company}`].join('\n');

function build(ctx: TemplateContext, subject: string, title: string, lines: string[], withSignIn = false): RenderedEmail {
  const action = withSignIn && ctx.appUrl ? { label: 'Sign in', url: ctx.appUrl } : undefined;
  return { subject, text: text(ctx, title, lines, action), html: layout(ctx, title, lines, action) };
}

const IF_NOT_YOU = 'If you did not expect this, tell your admin straight away.';

export const TEMPLATES = {
  'account.created': (d: { name: string; login: string; role: string }, ctx: TemplateContext) =>
    build(ctx, `Your ${ctx.company} account is ready`, `Welcome, ${d.name}`, [
      `An account has been made for you at ${ctx.company} with the role "${d.role}".`,
      `Sign in with: ${d.login}`,
      'Your admin will give you your password. Change it after you sign in for the first time.',
    ], true),

  'account.password_reset': (d: { name: string }, ctx: TemplateContext) =>
    build(ctx, `Your ${ctx.company} password was changed`, 'Your password was changed', [
      `Hello ${d.name}, an admin has set a new password for your account and signed you out on every device.`,
      'Ask your admin for the new password.',
      IF_NOT_YOU,
    ], true),

  'account.password_changed': (d: { name: string }, ctx: TemplateContext) =>
    build(ctx, `Your ${ctx.company} password was changed`, 'Your password was changed', [
      `Hello ${d.name}, the password of your account was just changed, and your other devices were signed out.`,
      IF_NOT_YOU,
    ]),

  'account.held': (d: { name: string; reason: string }, ctx: TemplateContext) =>
    build(ctx, `Your ${ctx.company} account is on hold`, 'Your account is on hold', [
      `Hello ${d.name}, your account has been put on hold, so you cannot sign in for now.`,
      `Reason: ${d.reason}`,
      'Contact your admin if you have questions.',
    ]),

  'account.released': (d: { name: string }, ctx: TemplateContext) =>
    build(ctx, `Your ${ctx.company} account is active again`, 'Your account is active again', [
      `Hello ${d.name}, the hold on your account has been lifted. You can sign in again.`,
    ], true),

  'account.locked': (d: { name: string; minutes: number }, ctx: TemplateContext) =>
    build(ctx, `Too many sign-in attempts on your ${ctx.company} account`, 'Your account is locked for a while', [
      `Hello ${d.name}, someone typed a wrong password for your account too many times, so sign-in is blocked for ${d.minutes} minutes.`,
      'If it was you, wait and try again. If it was not you, tell your admin – they can also give you a new password.',
    ]),

  /** SENSITIVE: carries a code. Its data is wiped once sent (see SENSITIVE_TEMPLATES). */
  'password.reset_code': (d: { name: string; code: string; minutes: number }, ctx: TemplateContext) => {
    if (!/^\d{6}$/.test(String(d.code ?? ''))) throw new MissingEmailDataError('password.reset_code');
    return build(ctx, `${d.code} is your ${ctx.company} verification code`, 'Your verification code', [
      `Hello ${d.name}, use this code to set a new password:`,
      d.code,
      `It works for ${d.minutes} minutes, once. Never share it – nobody from ${ctx.company} will ask for it.`,
      'If you did not ask to reset your password, ignore this email: your password stays the same.',
    ]);
  },

  test: (d: { name: string }, ctx: TemplateContext) =>
    build(ctx, `${ctx.company}: test email`, 'Email works', [
      `Hello ${d.name}, this is a test from ${ctx.company}. If you can read it, the email settings are right.`,
    ]),
} satisfies Record<string, (data: never, ctx: TemplateContext) => RenderedEmail>;

export type TemplateKey = keyof typeof TEMPLATES;
export type TemplateData<K extends TemplateKey> = Parameters<(typeof TEMPLATES)[K]>[0];

export const isTemplateKey = (key: string): key is TemplateKey => Object.prototype.hasOwnProperty.call(TEMPLATES, key);

/**
 * Emails that carry a secret. Their stored data is wiped once they are sent or given up on, they
 * are never retried by an admin (ask for a new code instead), and they are never logged in full.
 */
export const SENSITIVE_TEMPLATES: ReadonlySet<TemplateKey> = new Set(['password.reset_code']);
export const isSensitiveTemplate = (key: string): boolean => isTemplateKey(key) && SENSITIVE_TEMPLATES.has(key);

/** Renders a stored email. Throws for an unknown template – a bug, never worth retrying. */
export function renderEmail(key: string, data: unknown, ctx: TemplateContext): RenderedEmail {
  if (!isTemplateKey(key)) throw new UnknownTemplateError(key);
  const fn = TEMPLATES[key] as (d: unknown, c: TemplateContext) => RenderedEmail;
  return fn(data && typeof data === 'object' ? data : {}, ctx);
}

export class UnknownTemplateError extends Error {
  constructor(key: string) {
    super(`Unknown email template "${key}"`);
  }
}

/** The stored data is incomplete (e.g. a wiped code) – sending would be wrong, retrying won't help. */
export class MissingEmailDataError extends UnknownTemplateError {
  constructor(key: string) {
    super(key);
    this.message = `Email "${key}" has no data to send (it may have been wiped after a previous attempt)`;
  }
}
