import { computed, ref } from 'vue';
import { api } from '@/app/api';
import { kvGet, kvSet } from '@/app/offline-db';

/** What the till keeps on the device to sell offline (GET /sales/offline-snapshot). */
import type { TillOptionGroup } from '@/app/types';

export interface OfflineProduct {
  id: string; name: string; sku: string; barcode: string | null; productType: 'stock' | 'service'; sellingPrice: string; currency: string;
  trackInventory: boolean; minStock: string; parentId: string | null; categoryId: string | null; promoCategoryId: string | null; taxCodeId: string | null;
  onHand: string; listPrice: string; taxRate: string;
  /** Item options offered on this product, in order (Advanced POS). */
  optionGroupIds?: string[];
}
export interface OfflinePromotion {
  id: string; name: string; discountType: 'percent' | 'amount'; discountValue: string; appliesTo: 'all' | 'products' | 'categories' | 'options'; endsOn: string | null;
  productIds: string[]; categoryIds: string[]; optionIds?: string[]; remainingUnits: string | null; maxUnitsPerSale: string | null;
}
export interface OfflineSnapshot {
  generatedAt: string; businessDate: string; currency: string; timezone: string; pricesIncludeTax: boolean;
  products: OfflineProduct[]; categories: { id: string; name: string; parentId: string | null; active: boolean }[];
  promotions: OfflinePromotion[]; customers: { id: string; name: string; phone: string | null; loyaltyPoints: number; isNew?: boolean }[];
  second: { currency: string | null; rate: string | null; perBase: string | null; rateDate: string | null };
  optionGroups?: TillOptionGroup[];
  /** Loyalty rules, when points can be used (CRM & Loyalty). */
  loyalty?: { spendPerPoint: string; pointValue: string; minRedeemPoints: number } | null;
}

const keyFor = (orgId: string) => `snapshot:${orgId}`;
export const snapshot = ref<OfflineSnapshot | null>(null);
let loadedFor: string | null = null;

/** The saved snapshot for this business (from the device). */
export async function loadSnapshot(orgId: string) {
  if (loadedFor === orgId && snapshot.value) return snapshot.value;
  loadedFor = orgId;
  snapshot.value = (await kvGet<OfflineSnapshot>(keyFor(orgId)).catch(() => undefined)) ?? null;
  return snapshot.value;
}

/** Download a fresh snapshot and keep it on the device. Fails quietly: the saved one stays. */
export async function refreshSnapshot(orgId: string) {
  try {
    const fresh = (await api.get<{ data: OfflineSnapshot }>('/sales/offline-snapshot')).data;
    await kvSet(keyFor(orgId), fresh);
    loadedFor = orgId;
    snapshot.value = fresh;
  } catch {
    // Offline or not allowed: keep what we have.
  }
  return snapshot.value;
}

/** Minutes since the snapshot was taken (prices may have changed since). */
export const snapshotAge = computed(() => (snapshot.value ? Math.round((Date.now() - new Date(snapshot.value.generatedAt).getTime()) / 60_000) : null));
