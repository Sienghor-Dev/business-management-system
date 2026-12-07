import { dec, div, gt, round, sub, sum, toMoney, type DecimalInput } from './decimal';
import { currencyDecimals, roundCash } from './currency';
import { BusinessRuleError } from './errors';

export interface ChangeLine {
  currency: string;
  /** Handed back, in `currency`. */
  amount: string;
  /** Units of sale currency per 1 unit of `currency`. */
  rate: string;
  /** The same amount in sale currency (rounded to its minor unit). */
  amountBase: string;
}

export interface ChangeOptions {
  /** Sale (base) currency. */
  base: string;
  /** The other cash currency and its rate (units of base per 1 unit), when one is set. */
  second: string | null;
  secondRate: string | null;
  /** Units of the other currency per 1 base unit, when known exactly (the saved rate); else 1 ÷ secondRate. */
  secondPerBase?: string | null;
  /** A currency code, or "split": whole units of the decimal currency (dollars) and the rest in the other one. */
  changeIn: string;
}

/**
 * How change is handed back. Cash moves in note steps (no riel coins: 100 ៛), so what the customer
 * receives can differ slightly from the change due; `rounding` = due − handed back (positive = kept).
 */
export function makeChange(changeDue: DecimalInput, o: ChangeOptions): { lines: ChangeLine[]; rounding: string } {
  const due = dec(changeDue);
  if (!gt(due, 0)) return { lines: [], rounding: '0.0000' };
  const baseDecimals = currencyDecimals(o.base);
  const rateOf = (c: string) => {
    if (c === o.base) return '1';
    if (c === o.second && o.secondRate) return o.secondRate;
    throw new BusinessRuleError(`Change cannot be given in ${c}: set today's exchange rate first`);
  };
  const toCurrency = (amountBase: DecimalInput, c: string) =>
    c === o.base ? dec(amountBase) : round(o.secondPerBase ? dec(amountBase).times(o.secondPerBase) : div(amountBase, rateOf(c)), currencyDecimals(c) + 2);
  const toBase = (amount: DecimalInput, c: string) => (c === o.base ? dec(amount) : round(dec(amount).times(rateOf(c)), baseDecimals));
  const line = (c: string, amount: DecimalInput): ChangeLine => ({ currency: c, amount: toMoney(amount), rate: rateOf(c), amountBase: toMoney(toBase(amount, c)) });

  const parts: { currency: string; amount: string }[] = [];
  if (o.changeIn === 'split') {
    if (!o.second || !o.secondRate) throw new BusinessRuleError("Set today's exchange rate to give change in two currencies");
    // Whole units of the currency with cents (dollars), the remainder in the other one (riel).
    const major = currencyDecimals(o.base) > 0 ? o.base : currencyDecimals(o.second) > 0 ? o.second : null;
    if (!major) throw new BusinessRuleError('Split change needs a currency with cents, such as US dollars');
    const minor = major === o.base ? o.second : o.base;
    const whole = toCurrency(due, major).round(0, 0);
    const rest = sub(due, toBase(whole, major));
    parts.push({ currency: major, amount: whole.toString() }, { currency: minor, amount: roundCash(toCurrency(rest.lt(0) ? 0 : rest, minor), minor) });
  } else {
    if (o.changeIn !== o.base && o.changeIn !== o.second) throw new BusinessRuleError(`Change cannot be given in ${o.changeIn}`);
    parts.push({ currency: o.changeIn, amount: roundCash(toCurrency(due, o.changeIn), o.changeIn) });
  }
  const lines = parts.filter((p) => gt(p.amount, 0)).map((p) => line(p.currency, p.amount));
  return { lines, rounding: toMoney(sub(due, sum(lines.map((l) => l.amountBase)))) };
}
