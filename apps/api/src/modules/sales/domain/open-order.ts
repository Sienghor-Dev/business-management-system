import { ConflictError, add } from '@bms/shared';
import { itemKey } from './kitchen';

/** Bills whose saved copy has moved on: the device must reload before changing or paying it. */
export const staleBill = () => new ConflictError('This bill was changed on another device. Reload it and try again.', { reason: 'stale_bill' });

/** A paid, cancelled or merged bill cannot be changed or paid. */
export function assertOpen(order: { status: 'open' | 'paid' | 'cancelled' | 'merged' }) {
  if (order.status === 'merged') throw new ConflictError('This bill was merged into another one', { reason: 'bill_closed' });
  if (order.status === 'paid') throw new ConflictError('This bill has already been paid', { reason: 'bill_closed' });
  if (order.status === 'cancelled') throw new ConflictError('This bill was cancelled', { reason: 'bill_closed' });
}

/** How a bill is called: its table ("Table 4") or its name. */
export const billLabel = (o: { tableName: string | null; name: string | null }) => (o.tableName ? `Table ${o.tableName}${o.name ? ` (${o.name})` : ''}` : (o.name ?? 'Bill'));

interface MergeableLine { productId: string; optionIds: string[]; note: string | null; quantity: string; discountAmount: string; discountPercent: string | null }
/**
 * Bills merged: the same dish (product, options, note) with the same kind of discount becomes one line, so
 * the till shows it once. Amount discounts add up; a percentage stays as it is.
 */
export function combineLines<L extends MergeableLine>(lines: L[]): L[] {
  const out = new Map<string, L>();
  for (const l of lines) {
    const key = `${itemKey(l)}|${l.discountPercent ?? 'amount'}`;
    const prev = out.get(key);
    out.set(key, prev ? { ...prev, quantity: add(prev.quantity, l.quantity).toString(), discountAmount: add(prev.discountAmount, l.discountAmount).toString() } : l);
  }
  return [...out.values()];
}
