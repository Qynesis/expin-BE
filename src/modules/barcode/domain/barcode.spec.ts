import { cartonLabel, ean13Check, internalBarcode, isValidEan13, parseScan, scanKey } from './barcode.js';

describe('EAN-13', () => {
  it('check digit matches a real product code (4006381333931)', () => {
    expect(ean13Check('400638133393')).toBe('1');
    expect(isValidEan13('4006381333931')).toBe(true);
    expect(isValidEan13('4006381333932')).toBe(false);
  });

  it('in-house codes are in the 20 range and valid', () => {
    const code = internalBarcode(1);
    expect(code).toMatch(/^200000000001\d$/);
    expect(isValidEan13(code)).toBe(true);
    expect(isValidEan13(internalBarcode(9_999_999_999))).toBe(true);
  });

  it('refuses out-of-range sequence numbers', () => {
    expect(() => internalBarcode(0)).toThrow();
    expect(() => internalBarcode(10_000_000_000)).toThrow();
  });
});

describe('parseScan', () => {
  it('a unit label counts 1', () => expect(parseScan('2000000000015')).toEqual({ key: '2000000000015', code: '2000000000015', qty: 1, carton: false }));
  it('a carton label counts the whole carton', () => expect(parseScan('SOAP-1*24')).toEqual({ key: 'soap-1', code: 'SOAP-1', qty: 24, carton: true }));
  it('ignores case and spaces when matching', () => expect(parseScan(' Soap 1 ')?.key).toBe('soap1'));
  it.each(['', '   ', '*24', 'A*0', 'A*-3', 'A*x', 'A*1*2'])('rejects %j', (t) => expect(parseScan(t)).toBeNull());
  it('carton label text', () => expect(cartonLabel('SOAP-1', 24)).toBe('SOAP-1*24'));
  it('scanKey', () => expect(scanKey('Ab C')).toBe('abc'));
});
