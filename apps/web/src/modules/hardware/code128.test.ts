import { describe, expect, it } from 'vitest';
import { CODE128_PATTERNS, code128Svg, code128Symbols, code128Widths, encodable } from './code128';

/** Read the widths back into symbols, as a scanner would. */
const decode = (widths: number[]) => {
  const out: number[] = [];
  for (let i = 0; i < widths.length; ) {
    const len = widths.length - i === 7 ? 7 : 6;
    out.push(CODE128_PATTERNS.indexOf(widths.slice(i, i + len).join('') as (typeof CODE128_PATTERNS)[number]));
    i += len;
  }
  return out;
};

describe('Code 128', () => {
  it('has 107 distinct symbols of 11 modules with an even bar total (stop: 13)', () => {
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    CODE128_PATTERNS.forEach((p, i) => {
      const w = [...p].map(Number);
      expect(w.reduce((a, b) => a + b, 0)).toBe(i === 106 ? 13 : 11);
      expect(w.filter((_, j) => j % 2 === 0).reduce((a, b) => a + b, 0) % 2).toBe(0);
    });
  });

  it('encodes text in code set B with the weighted check symbol', () => {
    // Start B, P J J 1 2 3 C: (104 + 48·1 + 42·2 + 42·3 + 17·4 + 18·5 + 19·6 + 35·7) mod 103 = 55.
    expect(code128Symbols('PJJ123C')).toEqual([104, 48, 42, 42, 17, 18, 19, 35, 55, 106]);
  });

  it('packs an even run of digits in code set C', () => {
    // Start C, 12 34 56: (105 + 12·1 + 34·2 + 56·3) mod 103 = 353 mod 103 = 44.
    expect(code128Symbols('123456')).toEqual([105, 12, 34, 56, 44, 106]);
    // Odd length: code set B.
    expect(code128Symbols('12345')[0]).toBe(104);
  });

  it('round-trips through the bar widths', () => {
    for (const t of ['SKU-0042', '885000123456', 'Latte L']) expect(decode(code128Widths(t))).toEqual(code128Symbols(t));
  });

  it('refuses what it cannot print, and draws an SVG', () => {
    expect(encodable('ស្រា')).toBe(false);
    expect(() => code128Symbols('')).toThrow();
    expect(code128Svg('AB')).toMatch(/^<svg [^>]*viewBox="0 0 \d+ 40"/);
  });
});
