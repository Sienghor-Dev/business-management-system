import { describe, expect, it } from 'vitest';
import { makeChange } from './change';

const usdShop = { base: 'USD', second: 'KHR', secondRate: '0.0002439024' }; // 1 USD = 4,100 KHR
const rielShop = { base: 'KHR', second: 'USD', secondRate: '4100' };
const simple = (r: ReturnType<typeof makeChange>) => ({ lines: r.lines.map((l) => `${Number(l.amount)} ${l.currency} = ${Number(l.amountBase)}`), rounding: Number(r.rounding) });

describe('makeChange', () => {
  it('gives a USD shop its change in riel, rounded to 100 ៛', () => {
    // $2.37 = 9,717 ៛ → 9,700 ៛ (worth $2.37 at 2 decimals).
    expect(simple(makeChange('2.37', { ...usdShop, changeIn: 'KHR' }))).toEqual({ lines: ['9700 KHR = 2.37'], rounding: 0 });
  });

  it('splits change into whole dollars and riel for the cents', () => {
    expect(simple(makeChange('7.37', { ...usdShop, changeIn: 'split' }))).toEqual({ lines: ['7 USD = 7', '1500 KHR = 0.37'], rounding: 0 });
    // A riel shop: 30,000 ៛ = $7 (28,700 ៛) + 1,300 ៛.
    expect(simple(makeChange('30000', { ...rielShop, changeIn: 'split' }))).toEqual({ lines: ['7 USD = 28700', '1300 KHR = 1300'], rounding: 0 });
    // Less than a dollar: riel only.
    expect(simple(makeChange('0.50', { ...usdShop, changeIn: 'split' }))).toEqual({ lines: ['2100 KHR = 0.51'], rounding: -0.01 });
  });

  it('rounds riel change to the nearest 100 ៛ and reports what the business kept or gave', () => {
    expect(simple(makeChange('7645', { ...rielShop, changeIn: 'KHR' }))).toEqual({ lines: ['7600 KHR = 7600'], rounding: 45 });
    expect(simple(makeChange('7650', { ...rielShop, changeIn: 'KHR' }))).toEqual({ lines: ['7700 KHR = 7700'], rounding: -50 });
    // Less than half a step is not handed back at all.
    expect(simple(makeChange('40', { ...rielShop, changeIn: 'KHR' }))).toEqual({ lines: [], rounding: 40 });
  });

  it('gives change in dollars in a riel shop at the rate of the day', () => {
    expect(simple(makeChange('41000', { ...rielShop, changeIn: 'USD' }))).toEqual({ lines: ['10 USD = 41000'], rounding: 0 });
  });

  it('refuses a currency without a rate', () => {
    expect(() => makeChange('1', { base: 'USD', second: 'KHR', secondRate: null, changeIn: 'KHR' })).toThrow(/exchange rate/);
    expect(() => makeChange('1', { ...usdShop, changeIn: 'VND' })).toThrow(/cannot be given in VND/);
    expect(makeChange('0', { ...usdShop, changeIn: 'KHR' })).toEqual({ lines: [], rounding: '0.0000' });
  });
});
