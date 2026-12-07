import { ConflictError } from '@bms/shared';

/** Bills whose saved copy has moved on: the device must reload before changing or paying it. */
export const staleBill = () => new ConflictError('This bill was changed on another device. Reload it and try again.', { reason: 'stale_bill' });

/** A paid or cancelled bill cannot be changed or paid. */
export function assertOpen(order: { status: 'open' | 'paid' | 'cancelled' }) {
  if (order.status === 'paid') throw new ConflictError('This bill has already been paid', { reason: 'bill_closed' });
  if (order.status === 'cancelled') throw new ConflictError('This bill was cancelled', { reason: 'bill_closed' });
}

/** How a bill is called: its table ("Table 4") or its name. */
export const billLabel = (o: { tableName: string | null; name: string | null }) => (o.tableName ? `Table ${o.tableName}${o.name ? ` (${o.name})` : ''}` : (o.name ?? 'Bill'));
