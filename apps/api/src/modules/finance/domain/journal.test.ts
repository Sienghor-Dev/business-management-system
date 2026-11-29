import { describe, expect, it } from 'vitest';
import { consolidate, finalizeLines, reverseLines, signed } from './journal';
import { CAMBODIA_COA, MAPPING_KEYS } from './chart-of-accounts';

const base = { currency: 'KHR', exchangeRate: '1' };

describe('journal domain', () => {
  it('builds signed lines and validates balance', () => {
    const lines = [signed('cash', '7500', base), signed('revenue', '-7500', base), signed('zero', '0', base)];
    const r = finalizeLines(lines);
    expect(r.lines).toHaveLength(2);
    expect(r.total).toBe('7500.0000');
    expect(r.lines[1]).toMatchObject({ debit: '0.0000', credit: '7500.0000' });
  });
  it('rejects unbalanced entries', () => {
    expect(() => finalizeLines([signed('a', '100', base), signed('b', '-99.99', base)])).toThrow(/Unbalanced/);
  });
  it('reverses and consolidates', () => {
    const rev = reverseLines([signed('a', '10', base), signed('b', '-10', base)]);
    expect(rev[0]).toMatchObject({ debit: '0.0000', credit: '10.0000' });
    const merged = consolidate([signed('a', '5', base), signed('a', '7', base), signed('b', '-12', base)]);
    expect(merged).toHaveLength(2);
    expect(merged[0]!.debit).toBe('12.0000');
  });
  it('maps every posting role exactly once in the Cambodia chart', () => {
    for (const key of MAPPING_KEYS) expect(CAMBODIA_COA.filter((a) => a.mapping === key), key).toHaveLength(1);
    const codes = CAMBODIA_COA.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const a of CAMBODIA_COA) if (a.parent) expect(codes).toContain(a.parent);
  });
});
