import { describe, expect, it } from 'vitest';
import { priceOffline } from './price';
import type { OfflineSnapshot } from './snapshot';

const snap: OfflineSnapshot = {
  generatedAt: '2026-12-09T00:00:00Z', businessDate: '2026-12-09', currency: 'KHR', timezone: 'Asia/Phnom_Penh', pricesIncludeTax: false,
  products: [{
    id: 'p1', name: 'Noodles', sku: 'N1', barcode: null, productType: 'stock', sellingPrice: '10000', currency: 'KHR', trackInventory: true, minStock: '0',
    parentId: null, categoryId: null, promoCategoryId: null, taxCodeId: null, onHand: '10', listPrice: '10000', taxRate: '0',
  }],
  categories: [], promotions: [], customers: [],
  second: { currency: null, rate: null, perBase: null, rateDate: null },
  loyalty: { spendPerPoint: '1000', pointValue: '10', minRedeemPoints: 50 },
};
const line = [{ productId: 'p1', quantity: '1' }];

describe('offline points', () => {
  it('uses as many of the saved points as the sale allows, as an order discount', () => {
    const q = priceOffline(snap, line, { orderDiscount: '0' }, { balance: 300, redeem: 100_000_000 });
    expect(q.loyalty).toMatchObject({ redeemPoints: 300, redeemDiscount: '3000.0000', maxRedeemPoints: 300 });
    expect(q.total).toBe('7000.0000');
    expect(q.loyalty?.pointsToEarn).toBe(7);
  });

  it('never more than the sale comes to, and none below the minimum', () => {
    expect(priceOffline(snap, line, { orderDiscount: '0' }, { balance: 5000, redeem: 100_000_000 }).loyalty?.redeemPoints).toBe(1000);
    expect(priceOffline(snap, line, { orderDiscount: '0' }, { balance: 40, redeem: 100_000_000 }).loyalty?.redeemPoints).toBe(0);
  });

  it('shows the balance without using points when not asked', () => {
    const q = priceOffline(snap, line, { orderDiscount: '0' }, { balance: 300, redeem: 0 });
    expect(q.loyalty).toMatchObject({ balance: 300, redeemPoints: 0 });
    expect(q.total).toBe('10000.0000');
  });
});
