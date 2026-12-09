import { calculateSale, currencyDecimals, dec, discountCart, maxRedeemablePoints, mul, pointsEarned, redemptionValue, round, roundCashUp, toBusinessDate, toMoney, type ActivePromotion } from '@bms/shared';
import type { OfflineSnapshot } from './snapshot';

export interface OfflineCartLine { productId: string; quantity: string; discountAmount?: string; discountPercent?: string; options?: string[] }

/**
 * Price a cart on the device exactly as the server would (same shared code), from the saved snapshot:
 * list prices, VAT rates and promotions as they were when it was taken. Promotions that have ended since
 * are left out. Returns the same shape as POST /sales/quote, plus the unit prices to send with the sale.
 */
/** Points offline: the customer's balance as this device knows it, and how many to use (as many as allowed, like a quote). */
export interface OfflinePoints { balance: number; redeem: number }

export function priceOffline(snap: OfflineSnapshot, lines: OfflineCartLine[], order: { orderDiscount: string; orderDiscountPercent?: string }, points?: OfflinePoints | null) {
  const decimals = currencyDecimals(snap.currency);
  const byId = new Map(snap.products.map((p) => [p.id, p]));
  const products = lines.map((l) => {
    const p = byId.get(l.productId);
    if (!p) throw new Error('This product is not in the offline catalogue. Reconnect to sell it.');
    return p;
  });
  // Item options: the chosen options' price changes are part of the unit price, as on the server.
  const optionPrice = new Map((snap.optionGroups ?? []).flatMap((g) => g.options.map((o) => [o.id, o.priceDelta] as const)));
  const optionTax = new Map((snap.optionGroups ?? []).flatMap((g) => g.options.filter((o) => o.taxCodeId).map((o) => [o.id, { code: o.taxCodeId!, rate: o.taxRate ?? '0' }] as const)));
  // An option that taxes the item with another code (e.g. "Take away") sets the line's rate, as on the server.
  const taxRates = lines.map((l, i) => {
    const codes = new Map((l.options ?? []).flatMap((id) => (optionTax.has(id) ? [[optionTax.get(id)!.code, optionTax.get(id)!.rate] as const] : [])));
    if (codes.size > 1) throw new Error(`The options chosen for "${products[i]!.name}" set different taxes`);
    return codes.size ? [...codes.values()][0]! : products[i]!.taxRate;
  });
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
    .map((p) => ({ ...p, productIds: new Set(p.productIds), categoryIds: new Set(p.categoryIds), optionIds: new Set(p.optionIds ?? []) }));
  const cart = discountCart(
    lines.map((l, i) => ({
      productId: l.productId, parentId: products[i]!.parentId, categoryId: products[i]!.promoCategoryId, quantity: l.quantity,
      unitPrice: unitPrices[i]!, discountAmount: l.discountAmount ?? '0', discountPercent: l.discountPercent,
      options: (l.options ?? []).map((id) => ({ id, priceDelta: optionPrice.get(id)! })),
    })),
    promotions,
    { orderDiscount: order.orderDiscount, orderDiscountPercent: order.orderDiscountPercent, decimals },
  );
  // Points become an order discount worth points × point value, as on the server.
  const rules = points && snap.loyalty ? snap.loyalty : null;
  const maxRedeem = rules ? maxRedeemablePoints(points!.balance, cart.amountLeft, rules) : 0;
  const wanted = Math.min(points?.redeem ?? 0, maxRedeem);
  const redeem = rules && wanted >= Math.max(1, rules.minRedeemPoints) ? wanted : 0;
  const pointsOff = rules && redeem ? toMoney(redemptionValue(redeem, rules, decimals)) : '0.0000';
  const totals = calculateSale(
    lines.map((l, i) => ({ productId: l.productId, quantity: l.quantity, unitPrice: unitPrices[i]!, lineDiscount: cart.lineDiscounts[i]!, taxRate: taxRates[i]! })),
    dec(cart.orderDiscount).plus(pointsOff).toFixed(4),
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
    loyalty: rules
      ? {
          balance: points!.balance, spendPerPoint: rules.spendPerPoint, pointValue: rules.pointValue, minRedeemPoints: rules.minRedeemPoints,
          maxRedeemPoints: maxRedeem, redeemPoints: redeem, redeemDiscount: pointsOff, pointsToEarn: pointsEarned(totals.total, rules),
        }
      : null,
    lines: totals.lines.map((l, i) => ({
      ...l, name: products[i]!.name, sku: products[i]!.sku,
      promotionId: cart.promos[i]!.promotionId, promotionName: cart.promos[i]!.promotionName, promotionDiscount: cart.promos[i]!.discount, promotionUnits: cart.promos[i]!.units,
      manualDiscount: cart.manual[i]!,
    })),
    unitPrices,
  };
}
