import { escapeHtml, isSensitiveTemplate, renderEmail, TEMPLATES, UnknownTemplateError } from './email-templates.js';

const ctx = { company: 'Star Bangla Trading', appUrl: 'https://app.example.com' };

describe('email templates', () => {
  it('every template renders a subject, text and html', () => {
    const samples: Record<string, unknown> = {
      'account.created': { name: 'Rahim', login: 'rahim@shop.com', role: 'Sales' },
      'account.password_reset': { name: 'Rahim' },
      'account.password_changed': { name: 'Rahim' },
      'account.held': { name: 'Rahim', reason: 'Left the company' },
      'account.released': { name: 'Rahim' },
      'account.locked': { name: 'Rahim', minutes: 10 },
      'password.reset_code': { name: 'Rahim', code: '042917', minutes: 10 },
      test: { name: 'Rahim' },
    };
    expect(Object.keys(samples).sort()).toEqual(Object.keys(TEMPLATES).sort());
    for (const [key, data] of Object.entries(samples)) {
      const e = renderEmail(key, data, ctx);
      expect(e.subject.length).toBeGreaterThan(5);
      expect(e.text).toContain('Rahim');
      expect(e.html).toContain('Rahim');
      expect(e.html).toContain('Star Bangla Trading');
    }
  });

  it('escapes every value, so names and reasons can never inject HTML', () => {
    const e = renderEmail('account.held', { name: '<script>alert(1)</script>', reason: '"><img src=x onerror=1>' }, ctx);
    expect(e.html).not.toContain('<script>');
    expect(e.html).not.toContain('<img');
    expect(e.html).toContain('&lt;script&gt;');
    expect(escapeHtml(`a&b<c>"d'`)).toBe('a&amp;b&lt;c&gt;&quot;d&#39;');
  });

  it('adds a Sign in link only when APP_URL is set', () => {
    expect(renderEmail('account.created', { name: 'R', login: 'x', role: 'Sales' }, ctx).html).toContain('https://app.example.com');
    const noUrl = renderEmail('account.created', { name: 'R', login: 'x', role: 'Sales' }, { company: 'X' });
    expect(noUrl.html).not.toContain('href=');
  });

  it('never mentions a password value – only that it changed', () => {
    const e = renderEmail('account.password_reset', { name: 'Rahim', password: 'secret123' }, ctx);
    expect(e.html).not.toContain('secret123');
    expect(e.text).not.toContain('secret123');
  });

  it('the code email shows the code and refuses to render without one (after it was wiped)', () => {
    const e = renderEmail('password.reset_code', { name: 'Rahim', code: '042917', minutes: 10 }, ctx);
    expect(e.subject).toContain('042917');
    expect(e.text).toContain('042917');
    expect(() => renderEmail('password.reset_code', {}, ctx)).toThrow(UnknownTemplateError);
    expect(isSensitiveTemplate('password.reset_code')).toBe(true);
    expect(isSensitiveTemplate('account.created')).toBe(false);
  });

  it('an unknown template is an error (never retried)', () => {
    expect(() => renderEmail('nope', {}, ctx)).toThrow(UnknownTemplateError);
    expect(() => renderEmail('toString', {}, ctx)).toThrow(UnknownTemplateError);
  });
});
