import { dec } from '@bms/shared';

/** An item as the kitchen sees it: the product, its options and its note. Quantities of the same item add up. */
export interface KitchenItem { productId: string; optionIds: string[]; note: string | null; quantity: string }

/** "product|option,option|note": two lines with the same key are the same dish. */
export const itemKey = (i: { productId: string; optionIds: string[]; note: string | null }) => `${i.productId}|${[...i.optionIds].sort().join(',')}|${(i.note ?? '').trim()}`;

/** Quantities by key (zero quantities dropped). */
export function byKey(items: KitchenItem[]) {
  const m = new Map<string, { item: KitchenItem; quantity: ReturnType<typeof dec> }>();
  for (const i of items) {
    const k = itemKey(i);
    const cur = m.get(k);
    m.set(k, { item: cur?.item ?? i, quantity: (cur?.quantity ?? dec(0)).plus(i.quantity) });
  }
  return m;
}

/**
 * What to tell the kitchen: items on the bill that were not sent (`added`), and items sent that are no longer
 * on the bill and were not paid (`removed`, a void ticket). `sent` is what the kitchen has, by key.
 */
export function kitchenDelta(current: KitchenItem[], sent: Record<string, string>) {
  const now = byKey(current);
  const added: KitchenItem[] = [];
  const removed: KitchenItem[] = [];
  for (const [k, { item, quantity }] of now) {
    const d = quantity.minus(sent[k] ?? 0);
    if (d.gt(0)) added.push({ ...item, quantity: d.toString() });
  }
  for (const [k, q] of Object.entries(sent)) {
    const d = dec(q).minus(now.get(k)?.quantity ?? 0);
    if (d.gt(0)) removed.push({ ...keyParts(k), quantity: d.toString() });
  }
  return { added, removed };
}

/** The bill's items as the kitchen now has them, less what has just been paid. */
export function outstanding(current: KitchenItem[], paid: KitchenItem[] = []) {
  const now = byKey(current);
  for (const [k, { quantity }] of byKey(paid)) {
    const cur = now.get(k);
    if (cur) now.set(k, { ...cur, quantity: cur.quantity.minus(quantity) });
  }
  const out: Record<string, string> = {};
  for (const [k, { quantity }] of now) if (quantity.gt(0)) out[k] = quantity.toString();
  return out;
}

/** The product of a key (void tickets name items no longer on the bill). */
export const keyParts = (key: string) => {
  const [productId = '', options = '', ...note] = key.split('|');
  return { productId, optionIds: options ? options.split(',') : [], note: note.join('|') || null };
};
