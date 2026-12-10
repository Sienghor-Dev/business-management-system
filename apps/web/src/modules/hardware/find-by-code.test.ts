import { describe, expect, it } from 'vitest';
import { codeCandidates, matchesCode } from './find-by-code';

describe('find by code', () => {
  it('tries a UPC-A with and without the leading 0, and Khmer digits as 0–9', () => {
    expect(codeCandidates('036000291452')).toEqual(['036000291452', '0036000291452']);
    expect(codeCandidates('0036000291452')).toEqual(['0036000291452', '036000291452']);
    expect(codeCandidates('២០០០១២៣៤៥៦៧៨២')).toEqual(['2000123456782']);
    expect(codeCandidates(' RICE-5 ')).toEqual(['RICE-5']);
  });

  it('matches a barcode or, ignoring case, a SKU', () => {
    const p = { barcode: '036000291452', sku: 'Rice-5' };
    expect(matchesCode(p, '0036000291452')).toBe(true);
    expect(matchesCode(p, 'rice-5')).toBe(true);
    expect(matchesCode({ barcode: null, sku: 'TEA' }, '0036000291452')).toBe(false);
  });
});
