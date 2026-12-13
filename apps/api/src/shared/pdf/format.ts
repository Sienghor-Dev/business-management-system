import { currencyDecimals, dec, type DecimalInput } from '@bms/shared';

/**
 * Number formatting for PDF reports. Kept apart from ./pdf-report so report builders can import
 * these without pulling pdf-lib, fontkit and the embedded fonts into the Worker's startup:
 * ./pdf-report is loaded on demand when a PDF is actually generated (see ./respond).
 */

/** Format an amount with grouping; negatives in parentheses (accounting style). */
export function fmtAmount(value: DecimalInput | null | undefined, decimals = 2, opts: { parens?: boolean; blankZero?: boolean } = {}): string {
  if (value === null || value === undefined || value === '') return '';
  const v = dec(value);
  if (opts.blankZero && v.eq(0)) return '–';
  const [int, frac] = v.abs().toFixed(decimals).split('.') as [string, string | undefined];
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (frac ? `.${frac}` : '');
  return v.lt(0) ? ((opts.parens ?? true) ? `(${grouped})` : `-${grouped}`) : grouped;
}
export const moneyFormatter = (currency: string) => (v: DecimalInput | null | undefined, o?: { parens?: boolean; blankZero?: boolean }) => fmtAmount(v, currencyDecimals(currency), o);
export const fmtQty = (v: DecimalInput | null | undefined) => (v === null || v === undefined ? '' : dec(v).toFixed(6).replace(/\.?0+$/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ','));
