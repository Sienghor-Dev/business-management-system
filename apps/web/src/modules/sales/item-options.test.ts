import { describe, expect, it } from 'vitest';
import { optionLabel } from './option-label';
import { priceOffline } from './offline/price';
import type { OfflineSnapshot } from './offline/snapshot';

describe('item options', () => {
  it('names a bare number or percentage with its group', () => {
    expect(optionLabel('Size', 'Large')).toBe('Large');
    expect(optionLabel('Sugar', '50%')).toBe('Sugar 50%');
    expect(optionLabel('Shots', '2')).toBe('Shots 2');
    expect(optionLabel('Ice', 'No ice')).toBe('No ice');
  });

  const snap: OfflineSnapshot = {
    generatedAt: '2026-12-07T00:00:00Z', businessDate: '2026-12-07', currency: 'KHR', timezone: 'Asia/Phnom_Penh', pricesIncludeTax: false,
    products: [{
      id: 'p1', name: 'Milk tea', sku: 'T1', barcode: null, productType: 'stock', sellingPrice: '6000', currency: 'KHR', trackInventory: true, minStock: '0',
      parentId: null, categoryId: null, promoCategoryId: null, taxCodeId: null, onHand: '10', listPrice: '6000', taxRate: '0', optionGroupIds: ['g1'],
    }],
    categories: [],
    promotions: [{ id: 'pr', name: '10% off', discountType: 'percent', discountValue: '10', appliesTo: 'products', endsOn: null, productIds: ['p1'], categoryIds: [], remainingUnits: null, maxUnitsPerSale: null }],
    customers: [],
    second: { currency: null, rate: null, perBase: null, rateDate: null },
    optionGroups: [{ id: 'g1', name: 'Size', minSelect: 1, maxSelect: 1, options: [{ id: 'large', name: 'Large', priceDelta: '2000.0000', isDefault: false }] }],
  };

  it('prices options offline as the server does: in the unit price, promotions on the whole item', () => {
    const q = priceOffline(snap, [{ productId: 'p1', quantity: '2', options: ['large'] }], { orderDiscount: '0' });
    expect(q.unitPrices).toEqual(['8000.0000']);
    expect(q.total).toBe('14400.0000'); // 2 × 8,000 less 10%
  });

  it('refuses an option that is not in the saved catalogue', () => {
    expect(() => priceOffline(snap, [{ productId: 'p1', quantity: '1', options: ['gone'] }], { orderDiscount: '0' })).toThrow(/not in the offline catalogue/);
  });

  it('applies a promotion on options and an option\'s tax offline, as the server does', () => {
    const withExtras: OfflineSnapshot = {
      ...snap,
      products: [{ ...snap.products[0]!, taxRate: '10', optionGroupIds: ['g1', 'g2'] }],
      promotions: [{ id: 'free', name: 'Free large', discountType: 'percent', discountValue: '100', appliesTo: 'options', endsOn: null, productIds: [], categoryIds: [], optionIds: ['large'], remainingUnits: null, maxUnitsPerSale: null }],
      optionGroups: [...snap.optionGroups!, { id: 'g2', name: 'Serve', minSelect: 0, maxSelect: 1, options: [{ id: 'away', name: 'Take away', priceDelta: '0', isDefault: false, taxCodeId: 't0', taxRate: '0' }] }],
    };
    // Large free: 6,000 + VAT 10% dine in; take away is zero-rated.
    expect(priceOffline(withExtras, [{ productId: 'p1', quantity: '1', options: ['large'] }], { orderDiscount: '0' }).total).toBe('6600.0000');
    expect(priceOffline(withExtras, [{ productId: 'p1', quantity: '1', options: ['large', 'away'] }], { orderDiscount: '0' }).total).toBe('6000.0000');
  });
});
