import { describe, expect, it } from 'vitest';
import { asEan13, ean13CheckDigit, ean13Svg, ean13Widths, newStoreBarcode } from './ean13';

describe('EAN-13', () => {
  it('computes the check digit', () => {
    expect(ean13CheckDigit('400638133393')).toBe(1);
    expect(ean13CheckDigit('885000111222')).toBe(4);
  });

  it('accepts EAN-13 with a right check digit, and UPC-A as EAN-13', () => {
    expect(asEan13('4006381333931')).toBe('4006381333931');
    expect(asEan13('4006381333932')).toBeNull();
    expect(asEan13('036000291452')).toBe('0036000291452');
    expect(asEan13('RICE-5')).toBeNull();
  });

  it('makes store codes that start with 200 and check out', () => {
    let i = 0;
    const code = newStoreBarcode(() => (i++ % 10) / 10);
    expect(code).toMatch(/^200\d{10}$/);
    expect(code).toBe('2000123456782');
    expect(asEan13(code)).toBe(code);
  });

  it('draws 95 modules: guards, two halves of six digits', () => {
    const w = ean13Widths('4006381333931');
    expect(w).toHaveLength(59);
    expect(w.reduce((a, b) => a + b, 0)).toBe(95);
    // First digit 4 (LGLLGG): the second digit (0) is L = 3211, the third (0) is G = 1123.
    expect(w.slice(3, 7)).toEqual([3, 2, 1, 1]);
    expect(w.slice(7, 11)).toEqual([1, 1, 2, 3]);
    const svg = ean13Svg('4006381333931');
    expect(svg.match(/<rect/g)).toHaveLength(30);
    expect(svg).toContain('aria-label="Barcode 4006381333931"');
  });
});
