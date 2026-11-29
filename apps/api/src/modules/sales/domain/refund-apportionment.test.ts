import { describe, expect, it } from 'vitest';
import { dec, sum } from '@bms/shared';
import { calculateSale } from './sale-calculator';
import { apportionRefundLine } from './refund-apportionment';

/** Deterministic PRNG so a failure is reproducible from its seed. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

describe('apportionRefundLine (audit F-01, F-07)', () => {
  it('audit example: 3 × 5,000 − 5,000 discount + 10 % VAT, refund 1 unit → balanced share', () => {
    const share = apportionRefundLine({ quantity: '3', lineTotal: '11000', taxAmount: '1000', costTotal: '9000' }, { quantity: '0', amount: '0', taxAmount: '0' }, '1', 0);
    expect(dec(share.net).plus(share.tax).eq(share.amount)).toBe(true);
    expect(share).toEqual({ amount: '3667.0000', tax: '333.0000', net: '3334.0000', cost: '3000.0000' });
  });

  it('three single refunds of a 10.00 line return exactly 10.00 (not 9.99)', () => {
    const line = { quantity: '3', lineTotal: '10', taxAmount: '0', costTotal: '6' };
    const prior = { quantity: '0', amount: '0', taxAmount: '0' };
    const amounts: string[] = [];
    for (let i = 0; i < 3; i++) {
      const s = apportionRefundLine(line, prior, '1', 2);
      amounts.push(s.amount);
      prior.quantity = dec(prior.quantity).plus(1).toString();
      prior.amount = dec(prior.amount).plus(s.amount).toString();
    }
    expect(amounts).toEqual(['3.3300', '3.3300', '3.3400']);
    expect(sum(amounts).toFixed(2)).toBe('10.00');
  });

  it('rejects zero, negative and excessive quantities', () => {
    const line = { quantity: '2', lineTotal: '10', taxAmount: '0', costTotal: '0' };
    const none = { quantity: '0', amount: '0', taxAmount: '0' };
    expect(() => apportionRefundLine(line, none, '0', 2)).toThrow(RangeError);
    expect(() => apportionRefundLine(line, none, '-1', 2)).toThrow(RangeError);
    expect(() => apportionRefundLine(line, none, '3', 2)).toThrow(RangeError);
  });

  it('property: 2,000 random lines refunded in random steps — every share balances and the shares sum to the line', () => {
    const rand = rng(20261129);
    const pick = <T,>(xs: readonly T[]) => xs[Math.floor(rand() * xs.length)]!;
    let cases = 0;
    for (let n = 0; n < 2000; n++) {
      const decimals = pick([0, 2] as const);
      const qty = 1 + Math.floor(rand() * 12);
      const unit = decimals === 0 ? String(100 * (1 + Math.floor(rand() * 500))) : (1 + rand() * 99).toFixed(2);
      const gross = dec(unit).times(qty);
      const discount = rand() < 0.5 ? '0' : gross.times(rand() * 0.6).round(decimals, 0).toFixed(decimals);
      const taxRate = pick(['0', '10', '7.5'] as const);
      const pricesIncludeTax = rand() < 0.5;
      const { lines } = calculateSale([{ productId: 'p', quantity: String(qty), unitPrice: unit, lineDiscount: discount, taxRate }], '0', { pricesIncludeTax, decimals });
      const l = lines[0]!;
      const costTotal = dec(rand() * 1000).round(4, 0).toFixed(4);
      const line = { quantity: String(qty), lineTotal: l.lineTotal, taxAmount: l.taxAmount, costTotal };

      const prior = { quantity: '0', amount: '0', taxAmount: '0' };
      const taken = { amount: dec(0), tax: dec(0), net: dec(0), cost: dec(0) };
      let left = qty;
      while (left > 0) {
        const step = 1 + Math.floor(rand() * left);
        const s = apportionRefundLine(line, prior, String(step), decimals);
        cases++;
        // F-01: each refund line is internally balanced, non-negative, and in the currency's minor unit.
        expect(dec(s.net).plus(s.tax).eq(s.amount), `seed case ${n}`).toBe(true);
        for (const v of [s.amount, s.tax, s.net, s.cost]) expect(dec(v).gte(0), `seed case ${n}`).toBe(true);
        expect(dec(s.amount).eq(dec(s.amount).round(decimals, 0)), `seed case ${n}`).toBe(true);
        taken.amount = taken.amount.plus(s.amount);
        taken.tax = taken.tax.plus(s.tax);
        taken.net = taken.net.plus(s.net);
        taken.cost = taken.cost.plus(s.cost);
        prior.quantity = String(qty - left + step);
        prior.amount = taken.amount.toString();
        prior.taxAmount = taken.tax.toString();
        left -= step;
      }
      // F-07: fully refunded line returns exactly the line, its VAT, its net and its cost.
      expect(taken.amount.eq(l.lineTotal), `seed case ${n}`).toBe(true);
      expect(taken.tax.eq(l.taxAmount), `seed case ${n}`).toBe(true);
      expect(taken.net.eq(l.netAmount), `seed case ${n}`).toBe(true);
      expect(taken.cost.eq(costTotal), `seed case ${n}`).toBe(true);
    }
    expect(cases).toBeGreaterThan(2000);
  });
});
