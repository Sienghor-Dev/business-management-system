import { dec, gt, mul, round, type DecimalInput } from './decimal';

/** An active promotion as the POS sees it on a given business day. */
export interface ActivePromotion {
  id: string;
  name: string;
  discountType: 'percent' | 'amount';
  /** Percentage (e.g. "10") or an amount off each unit, in the sale currency. */
  discountValue: string;
  /** options: the promotion takes its discount off the price of the chosen options it names ("free topping"). */
  appliesTo: 'all' | 'products' | 'categories' | 'options';
  productIds: ReadonlySet<string>;
  categoryIds: ReadonlySet<string>;
  optionIds?: ReadonlySet<string>;
  /** Units still available across all sales; null = unlimited. */
  remainingUnits: string | null;
  /** Discounted units allowed in one sale; null = unlimited. */
  maxUnitsPerSale: string | null;
}

export interface PromotionLine {
  productId: string;
  /** A variant also matches promotions on its parent product. */
  parentId: string | null;
  categoryId: string | null;
  quantity: string;
  unitPrice: string;
  /** Item options chosen on the line, with their price change per unit. */
  options?: readonly { id: string; priceDelta: string }[];
}

export interface AppliedPromotion {
  promotionId: string | null;
  promotionName: string | null;
  /** Units sold at the promotion price (≤ line quantity). */
  units: string;
  /** Discount on the line, rounded to the currency's minor unit. */
  discount: string;
}

const NONE: AppliedPromotion = { promotionId: null, promotionName: null, units: '0', discount: '0' };
/** Smallest of the given limits (null = no limit); the first value is always present. */
const least = (first: DecimalInput, ...rest: (DecimalInput | null)[]) => rest.reduce<ReturnType<typeof dec>>((m, x) => (x !== null && dec(x).lt(m) ? dec(x) : m), dec(first));

/** What one unit's discount is taken from: the item's price, or the price added by the options the promotion names. */
function base(p: ActivePromotion, l: PromotionLine) {
  if (p.appliesTo !== 'options') return dec(l.unitPrice);
  const added = (l.options ?? []).filter((o) => p.optionIds?.has(o.id) && dec(o.priceDelta).gt(0)).reduce((s, o) => s.plus(o.priceDelta), dec(0));
  // Never more than the unit price (other options may take the price down).
  return added.gt(l.unitPrice) ? dec(l.unitPrice) : added;
}

function matches(p: ActivePromotion, l: PromotionLine) {
  if (p.appliesTo === 'all') return true;
  if (p.appliesTo === 'options') return (l.options ?? []).some((o) => p.optionIds?.has(o.id));
  if (p.appliesTo === 'products') return p.productIds.has(l.productId) || (!!l.parentId && p.productIds.has(l.parentId));
  return !!l.categoryId && p.categoryIds.has(l.categoryId);
}

/** Discount per unit, never more than what it is taken from (the unit price, or the options' price). */
function unitDiscount(p: ActivePromotion, from: ReturnType<typeof dec>) {
  const off = p.discountType === 'percent' ? mul(from, dec(p.discountValue).div(100)) : dec(p.discountValue);
  return off.gt(from) ? from : off;
}

/**
 * Pick the best promotion for each line (the largest discount for the customer), honouring each
 * promotion's remaining units and per-sale limit across the whole cart. Lines are served in cart
 * order; once a limit is used up, further units sell at the normal price. Promotions never combine
 * with each other on one line; a manual discount may still apply on top (decided by the caller).
 */
export function applyPromotions(lines: PromotionLine[], promotions: ActivePromotion[], decimals: number): AppliedPromotion[] {
  const usedInSale = new Map<string, ReturnType<typeof dec>>();
  return lines.map((l) => {
    let best: AppliedPromotion = NONE;
    for (const p of promotions) {
      if (!matches(p, l)) continue;
      const used = usedInSale.get(p.id) ?? dec(0);
      const remaining = p.remainingUnits === null ? null : dec(p.remainingUnits).minus(used);
      const perSale = p.maxUnitsPerSale === null ? null : dec(p.maxUnitsPerSale).minus(used);
      const units = least(l.quantity, remaining, perSale);
      if (!units.gt(0)) continue;
      const discount = round(units.times(unitDiscount(p, base(p, l))), decimals);
      if (gt(discount, best.discount)) best = { promotionId: p.id, promotionName: p.name, units: units.toString(), discount: discount.toFixed(4) };
    }
    if (best.promotionId) usedInSale.set(best.promotionId, (usedInSale.get(best.promotionId) ?? dec(0)).plus(best.units));
    return best;
  });
}
