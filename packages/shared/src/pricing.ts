import { dec, mul, round, sub, sum } from './decimal';
import { BusinessRuleError } from './errors';
import { applyPromotions, type ActivePromotion, type AppliedPromotion } from './promotions';

/** A cart line as priced at the till: the unit price used, and any manual discount the cashier gave. */
export interface CartLineInput {
  productId: string;
  parentId: string | null;
  categoryId: string | null;
  quantity: string;
  unitPrice: string;
  discountAmount: string;
  discountPercent?: string;
  /** Item options chosen, for promotions on options. */
  options?: readonly { id: string; priceDelta: string }[];
}

/**
 * Discounts for a cart, in the order the business applies them: automatic promotions first (best one per
 * line, within its limits), then the manual line discount on what is left, then the order discount.
 * Shared by the server and the offline till so both price a cart identically.
 */
export function discountCart(
  lines: CartLineInput[],
  promotions: ActivePromotion[],
  opts: { orderDiscount: string; orderDiscountPercent?: string; decimals: number },
): { promos: AppliedPromotion[]; manual: string[]; lineDiscounts: string[]; orderDiscount: string; amountLeft: string } {
  const { decimals } = opts;
  const promos = applyPromotions(
    lines.map((l) => ({ productId: l.productId, parentId: l.parentId, categoryId: l.categoryId, quantity: l.quantity, unitPrice: l.unitPrice, options: l.options })),
    promotions,
    decimals,
  );
  const gross = lines.map((l) => round(mul(l.quantity, l.unitPrice), decimals));
  const manual = lines.map((l, i) => {
    const afterPromo = sub(gross[i]!, promos[i]!.discount);
    const m = l.discountPercent !== undefined ? round(mul(afterPromo, dec(l.discountPercent).div(100)), decimals) : dec(l.discountAmount);
    if (m.gt(afterPromo)) throw new BusinessRuleError('A line discount cannot exceed the line amount');
    return m.toFixed(4);
  });
  const lineDiscounts = manual.map((m, i) => dec(m).plus(promos[i]!.discount).toFixed(4));
  const afterLines = sum(lines.map((_, i) => sub(gross[i]!, lineDiscounts[i]!).toString()));
  const orderDiscount = opts.orderDiscountPercent !== undefined ? round(mul(afterLines, dec(opts.orderDiscountPercent).div(100)), decimals).toFixed(4) : opts.orderDiscount;
  return { promos, manual, lineDiscounts, orderDiscount, amountLeft: sub(afterLines, orderDiscount).toFixed(4) };
}
