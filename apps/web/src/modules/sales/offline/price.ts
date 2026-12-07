import { calculateSale, currencyDecimals, dec, discountCart, mul, round, roundCashUp, toBusinessDate, toMoney, type ActivePromotion } from '@bms/shared';
import type { OfflineSnapshot } from './snapshot';

export interface OfflineCartLine { productId: string; quantity: string; discountAmount?: string; discountPercent?: string; options?: string[] }

/**
 * Price a cart on the device exactly as the server would (same shared code), from the saved snapshot:
 * list prices, VAT rates and promotions as they were when it was taken. Promotions that have ended since
 * are left out. Returns the same shape as POST /sales/quote, plus the unit prices to send with the sale.
 */
export function priceOffline(snap: OfflineSnapshot, lines: OfflineCartLine[], order: { orderDiscount: string; orderDiscountPercent?: string }) {
  const decimals = currencyDecimals(snap.currency);
  const byId = new Map(snap.products.map((p) => [p.id, p]));
  const products = lines.map((l) => {
    const p = byId.get(l.productId);
    if (!p) throw new Error('This product is not in the offline catalogue. Reconnect to sell it.');
    return p;
  });
  // Item options: the chosen options' price changes are part of the unit price, as on the server.
  const optionPrice = new Map((snap.optionGroups ?? []).flatMap((g) => g.options.map((o) => [o.id, o.priceDelta] as const)));
  const unitPrices = lines.map((l, i) => {
    const extra = (l.options ?? []).reduce((s, id) => {
      const d = optionPrice.get(id);
      if (d === undefined) throw new Error('An option chosen is not in the offline catalogue. Reconnect to sell it.');
      return s.plus(d);
    }, dec(0));
    return toMoney(dec(products[i]!.listPrice).plus(extra));
  });
  const today = toBusinessDate(new Date(), snap.timezone);
  const promotions: ActivePromotion[] = snap.promotions
    .filter((p) => !p.endsOn || p.endsOn >= today)
    .map((p) => ({ ...p, productIds: new Set(p.productIds), categoryIds: new Set(p.categoryIds) }));
  const cart = discountCart(
    lines.map((l, i) => ({
      productId: l.productId, parentId: products[i]!.parentId, categoryId: products[i]!.promoCategoryId, quantity: l.quantity,
      unitPrice: unitPrices[i]!, discountAmount: l.discountAmount ?? '0', discountPercent: l.discountPercent,
    })),
    promotions,
    { orderDiscount: order.orderDiscount, orderDiscountPercent: order.orderDiscountPercent, decimals },
  );
  const totals = calculateSale(
    lines.map((l, i) => ({ productId: l.productId, quantity: l.quantity, unitPrice: unitPrices[i]!, lineDiscount: cart.lineDiscounts[i]!, taxRate: products[i]!.taxRate })),
    cart.orderDiscount,
    { pricesIncludeTax: snap.pricesIncludeTax, decimals },
  );
  const s = snap.second;
  return {
    ...totals,
    currency: snap.currency,
    pricesIncludeTax: snap.pricesIncludeTax,
    orderDiscount: cart.orderDiscount,
    secondCurrency: s.currency,
    secondRate: s.rate,
    totalInSecond: s.currency && s.perBase ? roundCashUp(round(mul(totals.total, s.perBase), currencyDecimals(s.currency)), s.currency) : null,
    loyalty: null,
    lines: totals.lines.map((l, i) => ({
      ...l, name: products[i]!.name, sku: products[i]!.sku,
      promotionId: cart.promos[i]!.promotionId, promotionName: cart.promos[i]!.promotionName, promotionDiscount: cart.promos[i]!.discount, promotionUnits: cart.promos[i]!.units,
      manualDiscount: cart.manual[i]!,
    })),
    unitPrices,
  };
}
