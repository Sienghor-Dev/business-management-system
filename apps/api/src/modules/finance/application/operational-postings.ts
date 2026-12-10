import type { DbExecutor } from '@bms/database';
import { currencyDecimals, dec, div, isZero, mul, neg, round, sum, toBusinessDate, toMoney } from '@bms/shared';
import { hasFeature, type ServiceScope } from '../../../shared/context';
import { PostingService, type AccountRef, type PostingLine } from './posting-service';
import { PostingSourceRepository } from '../infrastructure/posting-source-repository';

const sources = (tx: DbExecutor, scope: ServiceScope) => new PostingSourceRepository(tx, scope.tenant.organizationId);

/**
 * Whether operational events must be posted. Once a business has a ledger, it keeps recording
 * every sale, refund, void and stock value change even while the Finance subscription is lapsed
 * (read-only): the entitlement limits what people can do in Finance, not what the books contain.
 * Skipping postings during a lapse left the ledger permanently incomplete after reactivation (audit F-04).
 */
async function ledgerActive(tx: DbExecutor, scope: ServiceScope) {
  if (hasFeature(scope.tenant, 'finance.ledger', 'write')) return true;
  return sources(tx, scope).ledgerInitialized();
}

/**
 * Ledger account receiving a tender. Cash goes to the register's drawer for its currency when a session is
 * open, else to a cash account in that currency, else to the mapped cash-on-hand account.
 */
async function tenderAccount(tx: DbExecutor, scope: ServiceScope, method: string, cashSessionId: string | null, currency: string): Promise<AccountRef> {
  if (method === 'cash') {
    const ledger = await sources(tx, scope).cashLedgerAccount(cashSessionId, currency);
    return ledger ? { id: ledger } : { key: 'cash_on_hand' };
  }
  if (method === 'bank_transfer') return { key: 'bank_default' };
  if (method === 'credit') return { key: 'accounts_receivable' };
  return { key: 'payment_clearing' };
}

export async function postSaleCompleted(tx: DbExecutor, scope: ServiceScope, saleId: string) {
  if (!(await ledgerActive(tx, scope))) return;
  const src = await sources(tx, scope).sale(saleId);
  if (!src) return;
  const { sale, lines, payments, change } = src;
  const taxes = await sources(tx, scope).taxCodeAccounts();
  const base = scope.tenant.organization.baseCurrency;
  const decimals = currencyDecimals(base);
  const out: PostingLine[] = [];
  // Cash: each drawer receives the whole amount tendered in its currency, and the change leaves the drawer
  // it was handed back from (dollars in, riel out). Sales before per-currency change recorded the tender net
  // of change; they have no change rows (nor rounding) and keep that form.
  const grossCash = change.length > 0 || !isZero(sale.changeRounding);
  // Cash in and change out of the same drawer net to one line per drawer and currency.
  const cash = new Map<string, PostingLine>();
  const addCash = (l: PostingLine) => {
    const k = JSON.stringify([l.account, l.currency, l.exchangeRate]);
    const prev = cash.get(k);
    if (!prev) return void cash.set(k, l);
    prev.amount = dec(prev.amount).plus(dec(l.amount));
    if (prev.foreignAmount !== undefined || l.foreignAmount !== undefined) prev.foreignAmount = dec(prev.foreignAmount ?? 0).plus(dec(l.foreignAmount ?? 0));
    prev.description = 'cash receipt less change';
  };
  for (const p of payments) {
    if (p.method === 'credit') continue;
    const foreign = p.currency !== base;
    const gross = grossCash && p.method === 'cash';
    const amount = gross ? (foreign ? toMoney(round(mul(p.amount, p.exchangeRate), decimals)) : p.amount) : p.amountApplied;
    (p.method === 'cash' ? addCash : (l: PostingLine) => out.push(l))({
      account: await tenderAccount(tx, scope, p.method, sale.cashSessionId, p.currency),
      amount,
      description: `${p.method} receipt`,
      currency: p.currency,
      exchangeRate: p.exchangeRate,
      foreignAmount: foreign ? (gross ? p.amount : toMoney(div(p.amountApplied, p.exchangeRate))) : undefined,
    });
  }
  for (const c of change) {
    addCash({ account: await tenderAccount(tx, scope, 'cash', sale.cashSessionId, c.currency), amount: neg(c.amountBase), description: 'Change given', currency: c.currency, exchangeRate: c.exchangeRate, foreignAmount: c.currency !== base ? neg(c.amount) : undefined });
  }
  out.unshift(...[...cash.values()].filter((l) => !dec(l.amount).eq(0) || !dec(l.foreignAmount ?? 0).eq(0)));
  // Change rounded to cash steps (no riel coins): what the business kept or gave is cash over/short.
  if (!isZero(sale.changeRounding)) out.push({ account: { key: 'cash_over_short' }, amount: neg(sale.changeRounding), description: 'Change rounding' });
  if (!isZero(sale.balanceDue)) out.push({ account: { key: 'accounts_receivable' }, amount: sale.balanceDue, partyType: 'customer', partyId: sale.customerId, description: 'Credit sale' });
  out.push({ account: { key: 'sales_revenue' }, amount: neg(sum(lines.map((l) => l.netAmount))), description: 'Sales revenue' });
  // Tips are paid with the sale but owed to staff.
  if (!isZero(sale.tipAmount)) out.push({ account: { key: 'tips_payable' }, amount: neg(sale.tipAmount), description: 'Tips owed to staff' });
  for (const l of lines) {
    if (isZero(l.taxAmount)) continue;
    const acc = l.taxCodeId ? taxes.get(l.taxCodeId)?.output : null;
    out.push({ account: acc ? { id: acc } : { key: 'output_vat' }, amount: neg(l.taxAmount), taxCodeId: l.taxCodeId, description: 'Output VAT' });
  }
  const cost = sum(lines.map((l) => l.costTotal));
  if (!cost.eq(0)) {
    out.push({ account: { key: 'cogs' }, amount: cost, description: 'Cost of goods sold' });
    out.push({ account: { key: 'inventory' }, amount: neg(cost), description: 'Inventory issued' });
  }
  await new PostingService(tx, scope).post({
    date: sale.businessDate,
    entryType: 'system',
    description: `Sale ${sale.saleNo}${sale.customerName ? ` — ${sale.customerName}` : ''}`,
    source: { type: 'sale', id: sale.id, event: 'completed', ref: sale.saleNo },
    lines: out,
  });
}

export async function postSaleVoided(tx: DbExecutor, scope: ServiceScope, saleId: string) {
  if (!(await ledgerActive(tx, scope))) return;
  const sale = (await sources(tx, scope).sale(saleId))?.sale;
  if (!sale) return;
  await new PostingService(tx, scope).reverseSource({ type: 'sale', id: saleId, event: 'completed' }, 'voided', toBusinessDate(new Date(), scope.tenant.organization.timezone), `Void of sale ${sale.saleNo}: ${sale.voidReason ?? ''}`);
}

export async function postSaleRefunded(tx: DbExecutor, scope: ServiceScope, saleId: string, refundId: string) {
  if (!(await ledgerActive(tx, scope))) return;
  const src = await sources(tx, scope).refund(refundId);
  if (!src) return;
  const { refund, lines: rl } = src;
  const taxes = await sources(tx, scope).taxCodeAccounts();
  const out: PostingLine[] = [{ account: { key: 'sales_returns' }, amount: sum(rl.map((x) => x.r.netAmount)), description: 'Sales return' }];
  for (const x of rl) {
    if (isZero(x.r.taxAmount)) continue;
    const acc = x.taxCodeId ? taxes.get(x.taxCodeId)?.output : null;
    out.push({ account: acc ? { id: acc } : { key: 'output_vat' }, amount: x.r.taxAmount, taxCodeId: x.taxCodeId, description: 'Output VAT reversed' });
  }
  // The part of the refund that cancels what the customer still owed is a credit note against the receivable (F-02).
  const credited = dec(refund.receivableCredit);
  const customerId = src.customerId;
  if (credited.gt(0)) out.push({ account: { key: 'accounts_receivable' }, amount: neg(credited), partyType: 'customer', partyId: customerId, description: 'Credit note against balance due' });
  const paidOut = dec(refund.total).minus(credited);
  if (paidOut.gt(0)) out.push({ account: await tenderAccount(tx, scope, refund.method, refund.cashSessionId, scope.tenant.organization.baseCurrency), amount: neg(paidOut), description: `Refund paid (${refund.method})` });
  const cost = sum(rl.map((x) => x.r.costTotal));
  if (refund.restock && !cost.eq(0)) {
    out.push({ account: { key: 'inventory' }, amount: cost, description: 'Returned to stock' });
    out.push({ account: { key: 'cogs' }, amount: neg(cost), description: 'COGS reversed' });
  }
  await new PostingService(tx, scope).post({ date: refund.businessDate, entryType: 'system', description: `Refund ${refund.refundNo}: ${refund.reason}`, source: { type: 'refund', id: refund.id, event: 'posted', ref: refund.refundNo }, lines: out });
}

/** Value changes from manual stock operations and counts. */
export async function postStockValueChange(tx: DbExecutor, scope: ServiceScope, reference: { type: 'stock_operation' | 'stock_count'; id: string; opening?: boolean; label: string }) {
  if (!(await ledgerActive(tx, scope))) return;
  const row = await sources(tx, scope).movementValue(reference.type, reference.id);
  const value = dec(row.value);
  if (value.eq(0)) return;
  const counter: AccountRef = reference.opening ? { key: 'opening_balance_equity' } : { key: 'inventory_adjustment' };
  await new PostingService(tx, scope).post({
    date: toBusinessDate(row.at ? new Date(row.at) : new Date(), scope.tenant.organization.timezone),
    entryType: 'system',
    description: `${reference.label} ${row.no ?? ''}`.trim(),
    source: { type: reference.type, id: reference.id, event: 'posted', ref: row.no ?? null },
    lines: [
      { account: { key: 'inventory' }, amount: value, description: 'Inventory value change' },
      { account: counter, amount: neg(value), description: reference.opening ? 'Opening stock' : 'Inventory adjustment' },
    ],
  });
}
