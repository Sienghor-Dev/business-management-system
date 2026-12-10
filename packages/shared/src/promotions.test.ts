import { describe, expect, it } from 'vitest';
import { applyPromotions, type ActivePromotion, type PromotionLine } from './promotions';

const promo = (over: Partial<ActivePromotion> = {}): ActivePromotion => ({
  id: 'p1', name: '10% off', discountType: 'percent', discountValue: '10', appliesTo: 'products',
  productIds: new Set(['rice']), categoryIds: new Set(), remainingUnits: null, maxUnitsPerSale: null, ...over,
});
const line = (over: Partial<PromotionLine> = {}): PromotionLine => ({ productId: 'rice', parentId: null, categoryId: null, quantity: '3', unitPrice: '12500', ...over });

describe('applyPromotions', () => {
  it('applies a percentage to every unit, rounded to the currency', () => {
    expect(applyPromotions([line()], [promo()], 0)).toEqual([{ promotionId: 'p1', promotionName: '10% off', units: '3', discount: '3750.0000' }]);
    expect(applyPromotions([line({ unitPrice: '1.99' })], [promo()], 2)[0]!.discount).toBe('0.6000'); // 3 × 0.199 = 0.597 → 0.60
  });

  it('caps an amount-off at the unit price', () => {
    expect(applyPromotions([line({ quantity: '2', unitPrice: '1000' })], [promo({ discountType: 'amount', discountValue: '1500' })], 0)[0]!.discount).toBe('2000.0000');
  });

  it('ignores products the promotion does not target, and matches variants through their parent', () => {
    expect(applyPromotions([line({ productId: 'soap' })], [promo()], 0)[0]!.promotionId).toBeNull();
    expect(applyPromotions([line({ productId: 'rice-5kg', parentId: 'rice' })], [promo()], 0)[0]!.promotionId).toBe('p1');
  });

  it('matches by category or for all products', () => {
    const byCat = promo({ appliesTo: 'categories', productIds: new Set(), categoryIds: new Set(['grains']) });
    expect(applyPromotions([line({ productId: 'x', categoryId: 'grains' }), line({ productId: 'y', categoryId: 'drinks' })], [byCat], 0).map((r) => r.promotionId)).toEqual(['p1', null]);
    expect(applyPromotions([line({ productId: 'anything' })], [promo({ appliesTo: 'all', productIds: new Set() })], 0)[0]!.promotionId).toBe('p1');
  });

  it('honours the remaining total units across the whole cart', () => {
    const limited = promo({ remainingUnits: '4' });
    const r = applyPromotions([line({ quantity: '3' }), line({ quantity: '3' })], [limited], 0);
    expect(r.map((x) => [x.units, x.discount])).toEqual([['3', '3750.0000'], ['1', '1250.0000']]);
  });

  it('honours the per-sale limit, also across several lines of the same promotion', () => {
    const perSale = promo({ maxUnitsPerSale: '2' });
    const r = applyPromotions([line({ quantity: '3' }), line({ quantity: '1' })], [perSale], 0);
    expect(r.map((x) => x.units)).toEqual(['2', '0']);
    expect(r[1]!.promotionId).toBeNull();
  });

  it('uses whichever limit is tighter', () => {
    expect(applyPromotions([line({ quantity: '10' })], [promo({ remainingUnits: '5', maxUnitsPerSale: '3' })], 0)[0]!.units).toBe('3');
    expect(applyPromotions([line({ quantity: '10' })], [promo({ remainingUnits: '2', maxUnitsPerSale: '3' })], 0)[0]!.units).toBe('2');
  });

  it('gives a sold-out promotion nothing', () => {
    expect(applyPromotions([line()], [promo({ remainingUnits: '0' })], 0)[0]!.promotionId).toBeNull();
  });

  it('picks the promotion with the bigger discount when several apply, never both', () => {
    const tenPct = promo();
    const twoThousandOff = promo({ id: 'p2', name: '2,000 off', discountType: 'amount', discountValue: '2000' });
    expect(applyPromotions([line({ quantity: '1' })], [tenPct, twoThousandOff], 0)[0]).toMatchObject({ promotionId: 'p2', discount: '2000.0000' });
  });

  it('works with fractional quantities (sold by weight)', () => {
    expect(applyPromotions([line({ quantity: '1.5', unitPrice: '8000' })], [promo({ maxUnitsPerSale: '1' })], 0)[0]).toMatchObject({ units: '1', discount: '800.0000' });
  });

  it('takes an options promotion off the price of the options it names ("free topping")', () => {
    const tea = line({ productId: 'tea', quantity: '2', unitPrice: '9000', options: [{ id: 'pearls', priceDelta: '1500' }, { id: 'large', priceDelta: '2000' }] });
    const free = promo({ id: 'free', name: 'Free pearls', discountValue: '100', appliesTo: 'options', productIds: new Set(), optionIds: new Set(['pearls']) });
    expect(applyPromotions([tea], [free], 0)[0]).toMatchObject({ promotionId: 'free', units: '2', discount: '3000.0000' });
    // An amount off is capped at the options' price; a line without the option does not match.
    expect(applyPromotions([tea], [{ ...free, discountType: 'amount', discountValue: '5000' }], 0)[0]!.discount).toBe('3000.0000');
    expect(applyPromotions([line({ options: [{ id: 'large', priceDelta: '2000' }] })], [free], 0)[0]!.promotionId).toBeNull();
    // Still the best single promotion per line: 10% of the item (1,800) loses to free pearls (3,000).
    const drinks = promo({ id: 'tenoff', appliesTo: 'all' });
    expect(applyPromotions([tea], [drinks, free], 0)[0]!.promotionId).toBe('free');
  });
});
