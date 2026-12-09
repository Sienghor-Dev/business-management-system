import { dec } from '@bms/shared';
import type { BillLineBody } from './useOpenBill';

/** The same dish: product, options, note and discount (quantities are what change). */
export const billItemKey = (l: BillLineBody) => JSON.stringify([l.productId, [...(l.options ?? [])].sort(), l.note ?? '', l.discountAmount ?? '', l.discountPercent ?? '']);

/** A line of the merged bill: a server line or a local one, at a quantity. */
export interface RebasedLine { from: 'server' | 'local'; index: number; quantity: string }

/**
 * Changes made to a bill on this till (offline, or while another device saved it) put on top of the bill as
 * the server has it now: per dish, what this till added or took off since its last save (`local − base`) is
 * applied to the server's lines. So a waiter adding two beers offline and another adding a soup online both
 * end up on the bill.
 */
export function rebaseLines(base: BillLineBody[], local: BillLineBody[], server: BillLineBody[]): RebasedLine[] {
  const total = (lines: BillLineBody[]) => {
    const m = new Map<string, ReturnType<typeof dec>>();
    for (const l of lines) m.set(billItemKey(l), (m.get(billItemKey(l)) ?? dec(0)).plus(l.quantity));
    return m;
  };
  const before = total(base);
  const now = total(local);
  const out: { from: 'server' | 'local'; index: number; quantity: ReturnType<typeof dec> }[] = server.map((l, index) => ({ from: 'server', index, quantity: dec(l.quantity) }));
  for (const key of new Set([...before.keys(), ...now.keys()])) {
    let delta = (now.get(key) ?? dec(0)).minus(before.get(key) ?? dec(0));
    if (delta.eq(0)) continue;
    const onServer = out.filter((o) => o.from === 'server' && billItemKey(server[o.index]!) === key);
    if (delta.gt(0)) {
      if (onServer.length) onServer[onServer.length - 1]!.quantity = onServer[onServer.length - 1]!.quantity.plus(delta);
      else out.push({ from: 'local', index: local.findIndex((l) => billItemKey(l) === key), quantity: delta });
    } else {
      // Taken off here: take it off the server's lines of that dish (never below nothing).
      for (const o of [...onServer].reverse()) {
        if (delta.gte(0)) break;
        const take = o.quantity.lt(delta.neg()) ? o.quantity : delta.neg();
        o.quantity = o.quantity.minus(take);
        delta = delta.plus(take);
      }
    }
  }
  return out.filter((o) => o.quantity.gt(0)).map((o) => ({ from: o.from, index: o.index, quantity: o.quantity.toString() }));
}
