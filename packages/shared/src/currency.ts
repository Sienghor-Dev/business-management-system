import { dec, round, type DecimalInput } from './decimal';

export interface CurrencyDefinition {
  code: string;
  name: string;
  symbol: string;
  /** Minor units used for display and final rounding of documents. */
  decimals: number;
}

export const CURRENCIES: Record<string, CurrencyDefinition> = {
  KHR: { code: 'KHR', name: 'Cambodian Riel', symbol: '៛', decimals: 0 },
  USD: { code: 'USD', name: 'US Dollar', symbol: '$', decimals: 2 },
  VND: { code: 'VND', name: 'Vietnamese Dong', symbol: '₫', decimals: 0 },
};

export const DEFAULT_CURRENCY = 'KHR';
export const SUPPORTED_CURRENCY_CODES = Object.keys(CURRENCIES) as [string, ...string[]];

export function currencyDecimals(code: string): number {
  const def = CURRENCIES[code];
  if (!def) throw new RangeError(`Unsupported currency: ${code}`);
  return def.decimals;
}

/** Round a document total to the currency's minor unit. */
export function roundToCurrency(amount: DecimalInput, code: string): string {
  const decimals = currencyDecimals(code);
  return round(amount, decimals).toFixed(4);
}

/** Convert an amount using a rate expressed as 1 unit of `from` = rate units of `to`. */
export function convert(amount: DecimalInput, rate: DecimalInput): string {
  return round(dec(amount).times(dec(rate)), 4).toFixed(4);
}

/**
 * The other currency a business handles in cash (Plan B): Cambodian shops take US dollars and riel side
 * by side, so a KHR business also takes USD and a USD business also takes KHR; a VND business takes USD.
 */
export function secondCurrencyFor(base: string): string | null {
  if (base === 'KHR') return 'USD';
  if (base === 'USD') return 'KHR';
  if (base === 'VND') return 'USD';
  return null;
}

/** How people quote a pair: the dollar first ("1 USD = 4,100 KHR"), otherwise the order given. */
export function quotePair(a: string, b: string): [from: string, to: string] {
  return b === 'USD' && a !== 'USD' ? [b, a] : [a, b];
}

/** Smallest amount of cash that changes hands: there are no riel coins, so riel cash moves in 100 ៛ steps. */
export const CASH_STEP: Record<string, string> = { KHR: '100', VND: '1000', USD: '0.01' };

/** Round a cash amount to the nearest note/coin step of its currency (half up). */
export function roundCash(amount: DecimalInput, code: string): string {
  const step = dec(CASH_STEP[code] ?? dec(1).div(dec(10).pow(currencyDecimals(code))));
  return dec(amount).div(step).round(0, 1).times(step).toFixed(4);
}

/** Round a cash amount up to the next step, so paying it always covers what is due. */
export function roundCashUp(amount: DecimalInput, code: string): string {
  const step = dec(CASH_STEP[code] ?? dec(1).div(dec(10).pow(currencyDecimals(code))));
  return dec(amount).div(step).round(0, 3).times(step).toFixed(4);
}
