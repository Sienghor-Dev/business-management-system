import { dec, round, type DecimalInput } from './decimal';

/** Big.js rounding modes. */
const DOWN = 0;
const UP = 3;
const whole = (v: ReturnType<typeof dec>, mode: 0 | 3) => Number(v.round(0, mode).toFixed(0));

/** Loyalty rules of a business, in its base currency. */
export interface LoyaltyRules {
  spendPerPoint: string;
  pointValue: string;
  minRedeemPoints: number;
}

/** Whole points earned on a sale total (after every discount, including points used on it). */
export function pointsEarned(total: DecimalInput, rules: Pick<LoyaltyRules, 'spendPerPoint'>): number {
  const t = dec(total);
  if (t.lte(0)) return 0;
  return whole(t.div(rules.spendPerPoint), DOWN);
}

/** The discount a number of points gives, to the currency's minor unit. */
export function redemptionValue(points: number, rules: Pick<LoyaltyRules, 'pointValue'>, decimals: number) {
  return round(dec(points).times(rules.pointValue), decimals);
}

/**
 * The most points usable on a sale: no more than the customer has, and no more than covers what is
 * left to pay (whole points only, so the discount never exceeds the amount).
 */
export function maxRedeemablePoints(balance: number, amountLeft: DecimalInput, rules: Pick<LoyaltyRules, 'pointValue'>): number {
  const left = dec(amountLeft);
  if (balance <= 0 || left.lte(0)) return 0;
  return Math.max(0, Math.min(balance, whole(left.div(rules.pointValue), DOWN)));
}

/**
 * Earned points to take back after a refund. Cumulative, so rounding never drifts: after refunds of
 * `refundedTotal` the sale should keep `earned × (1 − refunded / total)` points (rounded in the
 * business's favour), and a full refund takes back exactly what was earned.
 */
export function earnReversalDue(earned: number, total: DecimalInput, refundedTotal: DecimalInput, alreadyReversed: number): number {
  if (earned <= 0) return 0;
  const t = dec(total);
  const r = dec(refundedTotal);
  const target = t.lte(0) || r.gte(t) ? earned : whole(dec(earned).times(r).div(t), UP);
  return Math.max(0, Math.min(earned, target) - alreadyReversed);
}
