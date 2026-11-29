import Big from 'big.js';

/**
 * Exact decimal arithmetic for money and quantities.
 *
 * PostgreSQL NUMERIC values travel through the system as strings. All arithmetic
 * goes through these helpers so JavaScript floating point is never used for
 * financial values.
 */
Big.DP = 12;
Big.RM = Big.roundHalfUp;

export type DecimalInput = string | number | Big;

export const MONEY_SCALE = 4;
export const QUANTITY_SCALE = 6;
export const RATE_SCALE = 8;

export function dec(value: DecimalInput | null | undefined): Big {
  if (value === null || value === undefined || value === '') return new Big(0);
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new RangeError(`Invalid decimal value: ${value}`);
  }
  return new Big(value);
}

export const add = (...values: DecimalInput[]): Big => values.reduce<Big>((acc, v) => acc.plus(dec(v)), new Big(0));
export const sub = (a: DecimalInput, b: DecimalInput): Big => dec(a).minus(dec(b));
export const mul = (a: DecimalInput, b: DecimalInput): Big => dec(a).times(dec(b));
export function div(a: DecimalInput, b: DecimalInput): Big {
  const divisor = dec(b);
  if (divisor.eq(0)) throw new RangeError('Division by zero');
  return dec(a).div(divisor);
}
export const sum = (values: DecimalInput[]): Big => add(...values);
export const neg = (a: DecimalInput): Big => dec(a).times(-1);
export const abs = (a: DecimalInput): Big => dec(a).abs();

export const cmp = (a: DecimalInput, b: DecimalInput): -1 | 0 | 1 => dec(a).cmp(dec(b)) as -1 | 0 | 1;
export const eq = (a: DecimalInput, b: DecimalInput): boolean => dec(a).eq(dec(b));
export const gt = (a: DecimalInput, b: DecimalInput): boolean => dec(a).gt(dec(b));
export const gte = (a: DecimalInput, b: DecimalInput): boolean => dec(a).gte(dec(b));
export const lt = (a: DecimalInput, b: DecimalInput): boolean => dec(a).lt(dec(b));
export const lte = (a: DecimalInput, b: DecimalInput): boolean => dec(a).lte(dec(b));
export const isZero = (a: DecimalInput): boolean => dec(a).eq(0);
export const isNegative = (a: DecimalInput): boolean => dec(a).lt(0);
export const max = (a: DecimalInput, b: DecimalInput): Big => (gte(a, b) ? dec(a) : dec(b));
export const min = (a: DecimalInput, b: DecimalInput): Big => (lte(a, b) ? dec(a) : dec(b));

/** Round half-up (commercial rounding) to the given number of decimal places. */
export function round(value: DecimalInput, scale: number): Big {
  return dec(value).round(scale, Big.roundHalfUp);
}

/** Serialize for a NUMERIC(19,4) column. */
export const toMoney = (value: DecimalInput): string => round(value, MONEY_SCALE).toFixed(MONEY_SCALE);
/** Serialize for a NUMERIC(20,6) column. */
export const toQuantity = (value: DecimalInput): string => round(value, QUANTITY_SCALE).toFixed(QUANTITY_SCALE);
/** Serialize for a rate / unit cost column with high precision. */
export const toRate = (value: DecimalInput): string => round(value, RATE_SCALE).toFixed(RATE_SCALE);

/** Normalized string without trailing zeros, for API output and comparisons in tests. */
export const normalize = (value: DecimalInput): string => dec(value).toString();

export function isValidDecimalString(value: string, maxScale = MONEY_SCALE): boolean {
  return new RegExp(`^-?\\d{1,15}(\\.\\d{1,${maxScale}})?$`).test(value);
}

/**
 * Allocate `total` across `weights` proportionally so that the allocated parts
 * sum exactly to the rounded total (largest-remainder method). Used for
 * distributing discounts, additional purchase costs and taxes across lines.
 */
export function allocate(total: DecimalInput, weights: DecimalInput[], scale = MONEY_SCALE): string[] {
  const rounded = round(total, scale);
  const weightSum = sum(weights);
  if (weights.length === 0) return [];
  if (weightSum.eq(0)) {
    const parts = weights.map(() => new Big(0));
    parts[0] = rounded;
    return parts.map((p) => p.toFixed(scale));
  }
  const raw = weights.map((w) => rounded.times(dec(w)).div(weightSum));
  const floored = raw.map((r) => r.round(scale, Big.roundDown));
  let remainder = rounded.minus(sum(floored));
  const unit = new Big(1).div(new Big(10).pow(scale));
  const order = raw
    .map((r, i) => ({ i, frac: r.minus(floored[i]!) }))
    .sort((a, b) => b.frac.cmp(a.frac));
  const step = remainder.gte(0) ? unit : unit.times(-1);
  let k = 0;
  while (!remainder.eq(0) && order.length > 0) {
    const idx = order[k % order.length]!.i;
    floored[idx] = floored[idx]!.plus(step);
    remainder = remainder.minus(step);
    k++;
  }
  return floored.map((p) => p.toFixed(scale));
}

export { Big };
