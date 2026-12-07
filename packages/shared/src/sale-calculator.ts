import { add, allocate, dec, div, gt, lt, mul, round, sub, sum, type DecimalInput } from './decimal';
import { BusinessRuleError } from './errors';

export interface PricedLine {
  productId: string;
  quantity: string;
  unitPrice: string;
  lineDiscount: string;
  /** Percentage, e.g. "10" for 10% VAT. "0" when untaxed. */
  taxRate: string;
}

export interface CalculatedLine extends PricedLine {
  gross: string;
  discountAmount: string;
  netAmount: string;
  taxAmount: string;
  lineTotal: string;
}

export interface SaleTotals {
  lines: CalculatedLine[];
  subtotal: string;
  discountTotal: string;
  taxTotal: string;
  total: string;
}

const fx = (v: DecimalInput, d: number) => round(v, d).toFixed(4);

/**
 * Compute sale totals. All amounts are rounded to the currency's minor unit
 * per line, so the document total always equals the sum of its lines.
 */
export function calculateSale(lines: PricedLine[], orderDiscount: string, opts: { pricesIncludeTax: boolean; decimals: number }): SaleTotals {
  const d = opts.decimals;
  const gross = lines.map((l) => round(mul(l.quantity, l.unitPrice), d));
  const afterLine = lines.map((l, i) => {
    const v = sub(gross[i]!, l.lineDiscount);
    if (lt(v, 0)) throw new BusinessRuleError('A line discount cannot exceed the line amount');
    return v;
  });
  const base = sum(afterLine);
  if (gt(orderDiscount, base)) throw new BusinessRuleError('The order discount cannot exceed the order amount');
  const orderParts = allocate(round(orderDiscount, d), afterLine.map((a) => a.toString()), d);

  const calculated: CalculatedLine[] = lines.map((l, i) => {
    const amount = sub(afterLine[i]!, orderParts[i]!);
    const rate = div(l.taxRate, 100);
    let net, tax, total;
    if (opts.pricesIncludeTax) {
      total = amount;
      net = round(div(amount, add(1, rate)), d);
      tax = sub(total, net);
    } else {
      net = amount;
      tax = round(mul(net, rate), d);
      total = add(net, tax);
    }
    return {
      ...l,
      gross: fx(gross[i]!, d),
      discountAmount: fx(add(l.lineDiscount, orderParts[i]!), d),
      netAmount: fx(net, d),
      taxAmount: fx(tax, d),
      lineTotal: fx(total, d),
    };
  });
  return {
    lines: calculated,
    subtotal: fx(sum(gross.map(String)), d),
    discountTotal: fx(sum(calculated.map((c) => c.discountAmount)), d),
    taxTotal: fx(sum(calculated.map((c) => c.taxAmount)), d),
    total: fx(sum(calculated.map((c) => c.lineTotal)), d),
  };
}

export interface TenderInput {
  method: string;
  amount: string;
  /** Units of sale currency per 1 unit of the payment currency (1 when the same). */
  rate: string;
}

export interface AppliedTender extends TenderInput {
  amountInSaleCurrency: string;
  amountApplied: string;
}

/**
 * Allocate tenders to the sale total. Only cash can be over-tendered (change
 * is given in sale currency). A "credit" tender leaves a receivable balance.
 */
export function applyTenders(total: string, tenders: TenderInput[], decimals: number): { tenders: AppliedTender[]; paid: string; change: string; balanceDue: string } {
  const converted = tenders.map((t) => ({ ...t, amountInSaleCurrency: round(mul(t.amount, t.rate), decimals).toFixed(4) }));
  const credit = converted.filter((t) => t.method === 'credit');
  if (credit.length > 1) throw new BusinessRuleError('Only one credit tender is allowed');
  const nonCash = converted.filter((t) => t.method !== 'cash' && t.method !== 'credit');
  const cash = converted.filter((t) => t.method === 'cash');
  const nonCashTotal = sum(nonCash.map((t) => t.amountInSaleCurrency));
  if (gt(nonCashTotal, total)) throw new BusinessRuleError('Card, transfer and QR payments cannot exceed the amount due');
  const cashTotal = sum(cash.map((t) => t.amountInSaleCurrency));
  const creditTotal = sum(credit.map((t) => t.amountInSaleCurrency));
  const tendered = add(nonCashTotal, cashTotal, creditTotal);
  if (lt(tendered, total)) throw new BusinessRuleError(`Payment is short by ${sub(total, tendered).toString()}`);
  const change = sub(tendered, total);
  if (gt(change, cashTotal)) throw new BusinessRuleError('Change can only be given from cash');
  if (credit.length && gt(change, 0)) throw new BusinessRuleError('Do not over-tender on a credit sale');
  let changeLeft = change;
  const applied = converted.map((t) => {
    if (t.method !== 'cash' || changeLeft.eq(0)) return { ...t, amountApplied: t.amountInSaleCurrency };
    const take = dec(t.amountInSaleCurrency).lt(changeLeft) ? dec(t.amountInSaleCurrency) : changeLeft;
    changeLeft = changeLeft.minus(take);
    return { ...t, amountApplied: sub(t.amountInSaleCurrency, take).toFixed(4) };
  });
  return {
    tenders: applied,
    paid: sub(tendered, creditTotal).minus(change).toFixed(4),
    change: change.toFixed(4),
    balanceDue: creditTotal.toFixed(4),
  };
}
