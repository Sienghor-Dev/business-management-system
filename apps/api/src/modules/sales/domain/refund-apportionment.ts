import { type DecimalInput, dec, div, gt, lt, mul, round, sub } from '@bms/shared';

/** The values of one sale line that a refund takes a share of. */
export interface RefundableLine {
  quantity: DecimalInput;
  lineTotal: DecimalInput;
  taxAmount: DecimalInput;
  costTotal: DecimalInput;
}

/** What earlier refunds of the same line took: refunded quantity, and the money actually refunded (sums of `sale_refund_lines`). */
export interface PriorRefunds {
  quantity: DecimalInput;
  amount: DecimalInput;
  taxAmount: DecimalInput;
}

export interface RefundShare {
  amount: string;
  tax: string;
  net: string;
  cost: string;
}

/** Cost is kept at money scale (4 dp) regardless of the currency's minor unit. */
const COST_SCALE = 4;

/**
 * Share of a sale line returned by refunding `quantity` units.
 *
 * Invariants (audit F-01, F-07):
 * - `net + tax = amount` exactly, so the refund journal (Dr returns net, Dr VAT tax,
 *   Cr tender amount) always balances. Only `amount` and `tax` are rounded; `net`
 *   is derived by subtraction.
 * - The refund that empties the line takes the exact remainder of what earlier
 *   refunds *actually* took, so successive partial refunds sum to the line total.
 * - `cost` telescopes on cumulative quantity (round(C·q₁/Q) − round(C·q₀/Q)), so the
 *   shares sum to the line cost exactly whether or not earlier refunds restocked
 *   (non-restocked refund lines store a zero cost, so their sum cannot be used).
 */
export function apportionRefundLine(line: RefundableLine, prior: PriorRefunds, quantity: DecimalInput, decimals: number): RefundShare {
  const remainingQty = sub(line.quantity, prior.quantity);
  if (!gt(quantity, 0)) throw new RangeError('Refund quantity must be positive');
  if (gt(quantity, remainingQty)) throw new RangeError('Refund quantity exceeds the quantity still refundable');
  const last = remainingQty.eq(dec(quantity));
  const costAt = (q: DecimalInput) => round(mul(line.costTotal, div(q, line.quantity)), COST_SCALE);
  const cumulative = dec(prior.quantity).plus(dec(quantity));
  let cost = last ? sub(line.costTotal, costAt(prior.quantity)) : costAt(cumulative).minus(costAt(prior.quantity));
  if (lt(cost, 0)) cost = dec(0);
  let amount, tax;
  if (last) {
    amount = sub(line.lineTotal, prior.amount);
    tax = sub(line.taxAmount, prior.taxAmount);
  } else {
    const ratio = div(quantity, line.quantity);
    amount = round(mul(line.lineTotal, ratio), decimals);
    tax = round(mul(line.taxAmount, ratio), decimals);
    // Never let a partial refund overtake what is left (possible only through rounding on tiny remainders).
    const left = sub(line.lineTotal, prior.amount);
    if (gt(amount, left)) amount = left;
    const taxLeft = sub(line.taxAmount, prior.taxAmount);
    if (gt(tax, taxLeft)) tax = taxLeft;
    if (gt(tax, amount)) tax = amount;
  }
  const net = sub(amount, tax);
  return { amount: amount.toFixed(4), tax: tax.toFixed(4), net: net.toFixed(4), cost: cost.toFixed(4) };
}

/**
 * Quantity of an ingredient returned when `quantity` units of a line that used `used` of it in total are
 * refunded, after `prior` units were refunded already. Telescopes on cumulative quantity, so successive
 * refunds return exactly what the line used.
 */
export function ingredientShare(used: DecimalInput, lineQuantity: DecimalInput, prior: DecimalInput, quantity: DecimalInput) {
  const at = (q: DecimalInput) => round(mul(used, div(q, lineQuantity)), 6);
  return at(dec(prior).plus(dec(quantity))).minus(at(prior)).toFixed(6);
}
