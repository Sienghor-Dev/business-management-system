import { api, type Paged } from '@/app/api';
import type { Product } from '@/app/types';

/** Khmer digits (typed with the Khmer keyboard on) as 0–9. */
export const khmerDigits = (s: string) => s.replace(/[\u17e0-\u17e9]/g, (d) => String(d.charCodeAt(0) - 0x17e0));

/**
 * The ways a scanned code can be saved on a product: as read, and a UPC-A (12 digits) with or without the 0
 * that makes it an EAN-13 (scanners send either, depending on their settings).
 */
export function codeCandidates(code: string): string[] {
  const c = khmerDigits(code.trim());
  if (/^\d{12}$/.test(c)) return [c, `0${c}`];
  if (/^0\d{12}$/.test(c)) return [c, c.slice(1)];
  return [c];
}

/** The product a scanned code is for: its barcode, or its SKU (labels printed from a SKU). */
export const matchesCode = (p: Pick<Product, 'barcode' | 'sku'>, code: string) => {
  const c = khmerDigits(code.trim());
  return (!!p.barcode && codeCandidates(c).includes(p.barcode)) || p.sku.toLowerCase() === c.toLowerCase();
};

/** Finds the product with this barcode or SKU (active ones, or those `params` allow). */
export async function findByCode(code: string, params: Record<string, string | boolean | number> = { status: 'active' }): Promise<Product | null> {
  for (const c of codeCandidates(code)) {
    const r = await api.get<Paged<Product>>('/products', { ...params, search: c, pageSize: 5 });
    const hit = r.data.find((p) => matchesCode(p, c));
    if (hit) return hit;
  }
  return null;
}
