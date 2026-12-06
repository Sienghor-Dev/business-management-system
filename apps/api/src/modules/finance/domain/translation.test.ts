import { describe, expect, it } from 'vitest';
import { averageRate, converter, translateBalanceSheet, translateProfitAndLoss } from './translation';

const sec = (...amounts: string[]) => ({ lines: amounts.map((amount, i) => ({ accountId: String(i), code: String(i), name: `A${i}`, amount })), total: amounts.reduce((s, a) => s + Number(a), 0).toFixed(4) });

describe('report translation', () => {
  it('converts in the quoted direction exactly', () => {
    expect(converter('KHR', { from: 'USD', to: 'KHR', rate: '4100' }, 2)('41000')).toBe('10.0000');
    expect(converter('USD', { from: 'USD', to: 'KHR', rate: '4100' }, 0)('12.50')).toBe('51250.0000');
  });

  it('averages the rate in force each day, skipping days before the first rate', () => {
    const rates = [{ date: '2026-12-01', rate: '4000' }, { date: '2026-12-03', rate: '4200' }];
    // Dec 1–2 at 4,000, Dec 3–4 at 4,200 → 4,100.
    expect(averageRate(rates, '2026-12-01', '2026-12-04')).toEqual({ rate: '4100', days: 4 });
    // Nov 30 has no rate yet: averaged over Dec 1–2 only.
    expect(averageRate(rates, '2026-11-30', '2026-12-02')).toEqual({ rate: '4000', days: 2 });
    expect(averageRate([], '2026-12-01', '2026-12-31')).toBeNull();
  });

  it('re-adds P&L subtotals from converted lines', () => {
    const c = converter('KHR', { from: 'USD', to: 'KHR', rate: '4000' }, 2);
    const pl = translateProfitAndLoss({ revenue: sec('100000', '20000'), cogs: sec('40000'), expenses: sec('10000'), otherIncome: sec(), otherExpenses: sec(), grossProfit: '80000', grossMargin: '66.7', operatingProfit: '70000', netProfit: '70000' }, c);
    expect({ rev: pl.revenue.total, gross: pl.grossProfit, net: pl.netProfit, margin: pl.grossMargin }).toEqual({ rev: '30.0000', gross: '20.0000', net: '17.5000', margin: '66.7' });
  });

  it('keeps the balance sheet balanced, showing line rounding separately', () => {
    // 3 × 1,000 ៛ at 4,100 = 0.24 each (0.73 for 3,000): rounding 0.01 goes to a translation line.
    const c = converter('KHR', { from: 'USD', to: 'KHR', rate: '4100' }, 2);
    const bs = translateBalanceSheet({ assets: sec('1000', '1000', '1000'), liabilities: sec(), equity: { ...sec('3000'), currentEarnings: '0', total: '3000' }, totalLiabilitiesAndEquity: '3000', balanced: true }, c);
    expect({ assets: bs.assets.total, equity: bs.equity.total, rounding: bs.translationRounding, balanced: bs.balanced }).toEqual({ assets: '0.7200', equity: '0.7200', rounding: '-0.0100', balanced: true });
  });
});
