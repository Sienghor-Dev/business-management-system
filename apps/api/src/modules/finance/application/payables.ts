import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, dec, gt, mul, round, sub, toMoney } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { PostingService } from './posting-service';
import { BillPaymentRepository } from '../infrastructure/bill-payment-repository';

export async function loadCashAccount(tx: DbExecutor, organizationId: string, id: string) {
  const acc = await new BillPaymentRepository(tx, organizationId).cashAccount(id);
  if (!acc) throw new NotFoundError('Cash or bank account');
  if (!acc.active) throw new BusinessRuleError(`${acc.name} is inactive`);
  return acc;
}

/**
 * Settle (part of) a supplier bill or an expense. The payable is relieved at the
 * document's original rate; the cash/bank side uses the payment rate; any
 * difference is a realized exchange gain/loss.
 */
export async function recordBillPayment(
  tx: DbExecutor,
  scope: ServiceScope,
  doc: { type: 'purchase' | 'expense'; id: string; no: string; supplierId: string | null; currency: string; exchangeRate: string; balanceDue: string },
  input: { paymentDate: string; cashAccountId: string; amount: string; exchangeRate?: string; reference?: string | null },
) {
  if (gt(input.amount, doc.balanceDue)) throw new BusinessRuleError(`Payment exceeds the balance due (${doc.balanceDue})`);
  const cash = await loadCashAccount(tx, scope.tenant.organizationId, input.cashAccountId);
  const base = scope.tenant.organization.baseCurrency;
  if (cash.currency !== doc.currency && cash.currency !== base) throw new BusinessRuleError(`Pay ${doc.currency} bills from a ${doc.currency} or ${base} account`);
  const payRate = doc.currency === base ? '1' : (input.exchangeRate ?? doc.exchangeRate);
  const payableBase = toMoney(round(mul(input.amount, doc.exchangeRate), 4));
  const cashBase = toMoney(round(mul(input.amount, payRate), 4));
  const paymentNo = await nextDocumentNumber(tx, scope.tenant.organizationId, 'bill_payment');
  const repo = new BillPaymentRepository(tx, scope.tenant.organizationId);
  const payment = await repo.insert({
      paymentNo, documentType: doc.type, documentId: doc.id, supplierId: doc.supplierId,
      paymentDate: input.paymentDate, cashAccountId: cash.id, amount: toMoney(input.amount), currency: doc.currency, exchangeRate: payRate,
      amountBase: cashBase, reference: input.reference ?? null, createdBy: scope.tenant.userId,
    });
  const fx = sub(cashBase, payableBase);
  const foreign = doc.currency !== base;
  const entry = await new PostingService(tx, scope).post({
    date: input.paymentDate,
    entryType: 'system',
    description: `Payment ${paymentNo} for ${doc.no}`,
    source: { type: 'bill_payment', id: payment.id, event: 'posted', ref: paymentNo },
    lines: [
      { account: { key: 'accounts_payable' }, amount: payableBase, partyType: doc.supplierId ? 'supplier' : null, partyId: doc.supplierId, currency: doc.currency, exchangeRate: doc.exchangeRate, foreignAmount: foreign ? input.amount : undefined },
      { account: { id: cash.ledgerAccountId }, amount: dec(cashBase).neg(), currency: doc.currency, exchangeRate: payRate, foreignAmount: foreign ? dec(input.amount).neg() : undefined },
      ...(fx.eq(0) ? [] : [{ account: { key: 'fx_gain_loss' as const }, amount: fx, description: 'Realized exchange difference' }]),
    ],
  });
  await repo.setEntry(payment.id, entry?.id ?? null);
  return payment;
}

export const paymentStatus = (total: string, paid: string) => (dec(paid).gte(total) ? 'paid' : dec(paid).gt(0) ? 'partial' : 'unpaid') as 'paid' | 'partial' | 'unpaid';
