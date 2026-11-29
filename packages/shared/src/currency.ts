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
  THB: { code: 'THB', name: 'Thai Baht', symbol: '฿', decimals: 2 },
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
