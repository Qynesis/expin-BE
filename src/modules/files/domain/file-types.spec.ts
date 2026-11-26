import { cleanFileName, decodeBase64, sniffType } from './file-types.js';

const bytes = (...b: number[]) => Buffer.from(b);
const text = (s: string) => Buffer.from(s, 'latin1');

describe('sniffType reads the real type from the first bytes', () => {
  it.each([
    [bytes(0xff, 0xd8, 0xff, 0xe0), 'image/jpeg'],
    [bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0), 'image/png'],
    [text('RIFF\0\0\0\0WEBPVP8 '), 'image/webp'],
    [text('GIF89a....'), 'image/gif'],
    [text('%PDF-1.7\n'), 'application/pdf'],
  ])('%#', (buf, type) => expect(sniffType(buf)).toBe(type));

  it('refuses an executable renamed to .pdf', () => expect(sniffType(text('MZ\x90\0'))).toBeNull());
  it('refuses HTML (stored XSS)', () => expect(sniffType(text('<html><script>'))).toBeNull());
});

describe('decodeBase64', () => {
  it('accepts plain and data: URLs', () => {
    expect(decodeBase64('aGVsbG8=')?.toString()).toBe('hello');
    expect(decodeBase64('data:application/pdf;base64,aGVsbG8=')?.toString()).toBe('hello');
  });
  it('refuses broken base64', () => expect(decodeBase64('aGVsb$8=')).toBeNull());
});

describe('cleanFileName', () => {
  it('drops paths and dangerous characters', () => {
    expect(cleanFileName('../../etc/passwd')).toBe('passwd');
    expect(cleanFileName('C:\\Users\\x\\"receipt"<1>.pdf')).toBe('receipt1.pdf');
  });
  it('never returns empty', () => expect(cleanFileName('***')).toBe('file'));
});
