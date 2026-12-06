import { dec, round, sum, toMoney, type DecimalInput } from '@bms/shared';

/**
 * Showing the statements in the other currency (Plan B6; IAS 21 translation, for information only — the
 * books, tax returns and exports stay in the base currency). A converter turns a base amount into the
 * display currency using the quoted rate in its own direction (× or ÷), so 4,100 stays exact.
 */
export type Converter = (amount: DecimalInput) => string;

export function converter(base: string, quote: { from: string; to: string; rate: DecimalInput }, decimals: number): Converter {
  // quote: 1 `from` = rate `to`; base is one of the two.
  return (amount) => toMoney(round(quote.from === base ? dec(amount).times(dec(quote.rate)) : dec(amount).div(dec(quote.rate)), decimals));
}

/**
 * Average of the rate in force on each day of [from, to] (the latest saved rate on or before that day).
 * Days before the first saved rate are skipped. `rates` are quoted the same way and sorted by date.
 */
export function averageRate(rates: { date: string; rate: string }[], from: string, to: string): { rate: string; days: number } | null {
  if (!rates.length || from > to) return null;
  let i = -1;
  const picked: string[] = [];
  for (let d = from; d <= to; d = nextDay(d)) {
    while (i + 1 < rates.length && rates[i + 1]!.date <= d) i++;
    if (i >= 0) picked.push(rates[i]!.rate);
    if (picked.length > 3700) break; // ten years of days is plenty
  }
  if (!picked.length) return null;
  return { rate: sum(picked).div(picked.length).round(6, 1).toString(), days: picked.length };
}

const nextDay = (d: string) => new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

type Section = { lines: { amount: string }[]; total: string };
const section = <S extends Section>(s: S, c: Converter): S => {
  const lines = s.lines.map((l) => ({ ...l, amount: c(l.amount) }));
  return { ...s, lines, total: toMoney(sum(lines.map((l) => l.amount))) };
};

/** P&L at one (average) rate; subtotals are re-added from the converted lines so the statement adds up. */
export function translateProfitAndLoss<P extends { revenue: Section; cogs: Section; expenses: Section; otherIncome: Section; otherExpenses: Section; grossProfit: string; grossMargin: string | null; operatingProfit: string; netProfit: string }>(pl: P, c: Converter): P {
  const revenue = section(pl.revenue, c), cogs = section(pl.cogs, c), expenses = section(pl.expenses, c), otherIncome = section(pl.otherIncome, c), otherExpenses = section(pl.otherExpenses, c);
  const gross = dec(revenue.total).minus(cogs.total);
  const operating = gross.minus(expenses.total);
  const net = operating.plus(otherIncome.total).minus(otherExpenses.total);
  return {
    ...pl, revenue, cogs, expenses, otherIncome, otherExpenses,
    grossProfit: toMoney(gross), grossMargin: dec(revenue.total).eq(0) ? null : gross.div(revenue.total).times(100).toFixed(1), operatingProfit: toMoney(operating), netProfit: toMoney(net),
  };
}

/**
 * Balance sheet at the closing rate. Every line is converted at the same rate, so it still balances apart
 * from rounding of individual lines, which is shown as a translation rounding line in equity.
 */
export function translateBalanceSheet<B extends { assets: Section; liabilities: Section; equity: Section & { currentEarnings: string; total: string }; totalLiabilitiesAndEquity: string; balanced: boolean }>(bs: B, c: Converter): B & { translationRounding: string } {
  const assets = section(bs.assets, c), liabilities = section(bs.liabilities, c);
  const eq = section(bs.equity, c);
  const currentEarnings = c(bs.equity.currentEarnings);
  let totalEquity = dec(eq.total).plus(currentEarnings);
  let rounding = dec(0);
  if (bs.balanced) {
    // The books balance; any difference here comes only from rounding each line.
    rounding = dec(assets.total).minus(dec(liabilities.total).plus(totalEquity));
    totalEquity = totalEquity.plus(rounding);
  }
  const totalLE = dec(liabilities.total).plus(totalEquity);
  return {
    ...bs, assets, liabilities, equity: { ...eq, currentEarnings, total: toMoney(totalEquity) },
    totalLiabilitiesAndEquity: toMoney(totalLE), balanced: dec(assets.total).eq(totalLE), translationRounding: toMoney(rounding),
  };
}
