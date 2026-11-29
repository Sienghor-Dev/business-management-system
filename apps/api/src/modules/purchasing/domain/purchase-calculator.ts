import { BusinessRuleError, add, allocate, dec, div, lt, mul, round, sub, sum, toMoney } from '@bms/shared';

export interface PurchaseLineIn {
  quantity: string;
  unitCost: string;
  discountAmount: string;
  /** Percent, e.g. "10". */
  taxRate: string;
  /** Recoverable input VAT is booked separately; otherwise it is capitalized into cost. */
  taxRecoverable: boolean;
}

export interface PurchaseLineOut extends PurchaseLineIn {
  netAmount: string;
  taxAmount: string;
  lineTotal: string;
  allocatedAdditionalCost: string;
  /** Capitalized unit cost in base currency (8 dp). */
  landedUnitCostBase: string;
}

export interface PurchaseTotals {
  lines: PurchaseLineOut[];
  subtotal: string;
  discountTotal: string;
  additionalCostTotal: string;
  taxTotal: string;
  total: string;
  totalBase: string;
}

/**
 * Purchase bill math in document currency, with base-currency landed costs.
 * Additional costs (freight, duties) are allocated to lines by net value.
 */
export function calculatePurchase(lines: PurchaseLineIn[], additionalCosts: string[], opts: { pricesIncludeTax: boolean; exchangeRate: string }): PurchaseTotals {
  const computed = lines.map((l) => {
    const gross = round(mul(l.quantity, l.unitCost), 4);
    const amount = sub(gross, l.discountAmount);
    if (lt(amount, 0)) throw new BusinessRuleError('A line discount cannot exceed the line amount');
    const rate = div(l.taxRate, 100);
    const net = opts.pricesIncludeTax ? round(div(amount, add(1, rate)), 4) : amount;
    const tax = opts.pricesIncludeTax ? sub(amount, net) : round(mul(net, rate), 4);
    return { l, gross, net, tax };
  });
  const additional = sum(additionalCosts);
  const allocations = allocate(additional, computed.map((c) => c.net.toString()));
  const out: PurchaseLineOut[] = computed.map((c, i) => {
    const capitalized = add(c.net, allocations[i]!, c.l.taxRecoverable ? 0 : c.tax);
    return {
      ...c.l,
      netAmount: toMoney(c.net),
      taxAmount: toMoney(c.tax),
      lineTotal: toMoney(add(c.net, c.tax)),
      allocatedAdditionalCost: allocations[i]!,
      landedUnitCostBase: round(div(mul(capitalized, opts.exchangeRate), c.l.quantity), 8).toFixed(8),
    };
  });
  const total = add(sum(out.map((l) => l.lineTotal)), additional);
  return {
    lines: out,
    subtotal: toMoney(sum(computed.map((c) => c.gross.toString()))),
    discountTotal: toMoney(sum(lines.map((l) => l.discountAmount))),
    additionalCostTotal: toMoney(additional),
    taxTotal: toMoney(sum(out.map((l) => l.taxAmount))),
    total: toMoney(total),
    totalBase: toMoney(round(mul(total, opts.exchangeRate), 4)),
  };
}

export { dec };
