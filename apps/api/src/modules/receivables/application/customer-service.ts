import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, dec, gt, neg, toMoney } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { PostingService } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import { CustomerRepository, type CustomerValues } from '../infrastructure/customer-repository';

export class CustomerService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new CustomerRepository(db, this.orgId);
  }

  list(search?: string) {
    return this.repo().listWithBalances(search);
  }

  async get(id: string, executor: DbExecutor = this.scope.db) {
    const c = await this.repo(executor).find(id);
    if (!c) throw new NotFoundError('Customer');
    return c;
  }

  async statement(id: string) {
    const customer = await this.get(id);
    const [sales, payments] = await Promise.all([this.repo().recentSales(id), this.repo().payments(id)]);
    return { customer, sales, payments };
  }

  async create(input: CustomerValues) {
    return this.scope.db.transaction(async (tx) => {
      const row = await this.repo(tx).insert(input);
      await audit(tx, this.scope, { action: 'customer.created', entityType: 'customer', entityId: row.id, summary: `Customer "${row.name}" created` });
      return row;
    });
  }

  async update(id: string, input: Partial<CustomerValues>) {
    return this.scope.db.transaction(async (tx) => {
      const before = await this.get(id, tx);
      const row = await this.repo(tx).update(id, input);
      await audit(tx, this.scope, { action: 'customer.updated', entityType: 'customer', entityId: id, summary: `Customer "${row.name}" updated`, changes: diff(before, input) });
      return row;
    });
  }

  /** Receive payment against a credit sale: Dr cash/bank, Cr Accounts receivable. */
  async receivePayment(input: { saleId: string; paymentDate: string; cashAccountId: string; amount: string; reference?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const sale = await repo.lockSale(input.saleId);
      if (!sale || !sale.customerId) throw new NotFoundError('Credit sale');
      if (sale.status !== 'completed') throw new BusinessRuleError('This sale is voided');
      if (gt(input.amount, sale.balanceDue)) throw new BusinessRuleError(`Payment exceeds the balance due (${sale.balanceDue})`);
      const cash = await loadCashAccount(tx, this.orgId, input.cashAccountId);
      const paymentNo = await nextDocumentNumber(tx, this.orgId, 'customer_payment');
      const p = await repo.recordPayment({ paymentNo, customerId: sale.customerId, saleId: sale.id, paymentDate: input.paymentDate, cashAccountId: cash.id, amount: toMoney(input.amount), reference: input.reference ?? null, createdBy: this.scope.tenant.userId });
      const entry = await new PostingService(tx, this.scope).post({
        date: input.paymentDate, entryType: 'system', description: `Customer payment ${paymentNo} for ${sale.saleNo}`,
        source: { type: 'customer_payment', id: p.id, event: 'posted', ref: paymentNo },
        lines: [{ account: { id: cash.ledgerAccountId }, amount: input.amount }, { account: { key: 'accounts_receivable' }, amount: neg(input.amount), partyType: 'customer', partyId: sale.customerId }],
      });
      await repo.setPaymentEntry(p.id, entry?.id ?? null);
      await repo.applyToSale(sale.id, { balanceDue: toMoney(dec(sale.balanceDue).minus(input.amount)), amountPaid: toMoney(dec(sale.amountPaid).plus(input.amount)) });
      await audit(tx, this.scope, { action: 'customer.payment', entityType: 'sale', entityId: sale.id, summary: `${paymentNo}: received ${input.amount} for ${sale.saleNo}` });
      return p;
    });
  }
}
