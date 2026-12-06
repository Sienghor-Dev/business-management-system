import type { tables, DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError, add, addDays, dec, div, mul, neg, round, sub, toBusinessDate, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { can, type ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { findExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { effectiveRates } from '../../tax/infrastructure/tax-rate-resolver';
import { PostingService } from '../../finance/application/posting-service';
import { paymentStatus, recordBillPayment } from '../../finance/application/payables';
import { ExpenseRepository, type ExpenseListQuery } from '../infrastructure/expense-repository';

interface ExpenseInput {
  categoryId: string; supplierId?: string | null; payeeName?: string | null; expenseDate: string; dueDate?: string | null; description: string;
  reference?: string | null; currency?: string; exchangeRate?: string; amount: string; amountIncludesTax: boolean; taxCodeId?: string | null;
  withholdingRuleId?: string | null; submit: boolean; payNow?: { cashAccountId: string; paymentDate?: string };
}

/**
 * Expenses are accrued on approval (Dr expense / Cr payable) and settled by
 * payments (Dr payable / Cr cash) — two distinct accounting events, even for a
 * paid-on-the-spot expense.
 */
export class ExpenseService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new ExpenseRepository(db, this.orgId);
  }

  private lock(tx: DbExecutor, id: string) {
    return this.repo(tx).lock(id);
  }

  private async compute(tx: DbExecutor, input: ExpenseInput) {
    const repo = this.repo(tx);
    if (!(await repo.findCategory(input.categoryId))) throw new NotFoundError('Expense category');
    if (input.supplierId && !(await repo.findSupplier(input.supplierId))) throw new NotFoundError('Supplier');
    const base = this.scope.tenant.organization.baseCurrency;
    const currency = input.currency ?? base;
    const rate = currency === base ? '1' : (input.exchangeRate ?? (await findExchangeRate(tx, this.orgId, currency, base, input.expenseDate)));
    let taxRate = '0';
    if (input.taxCodeId) {
      const code = await repo.findTaxCode(input.taxCodeId);
      if (!code) throw new NotFoundError('Tax code');
      taxRate = (await effectiveRates(tx, this.orgId, [code.id], input.expenseDate)).get(code.id) ?? '0';
    }
    const r = div(taxRate, 100);
    const subtotal = input.amountIncludesTax ? round(div(input.amount, add(1, r)), 4) : dec(input.amount);
    const tax = input.amountIncludesTax ? sub(input.amount, subtotal) : round(mul(subtotal, r), 4);
    let withholding = dec(0);
    if (input.withholdingRuleId) {
      const w = await repo.findWithholdingRule(input.withholdingRuleId);
      if (!w || !w.active) throw new NotFoundError('Withholding tax rule');
      withholding = round(mul(subtotal, div(w.rate, 100)), 4);
    }
    const total = add(subtotal, tax);
    return { currency, rate, taxRate, subtotal: toMoney(subtotal), tax: toMoney(tax), total: toMoney(total), withholding: toMoney(withholding), payable: toMoney(sub(total, withholding)) };
  }

  async create(input: ExpenseInput) {
    const id = await this.scope.db.transaction(async (tx) => {
      const c = await this.compute(tx, input);
      const expenseNo = await nextDocumentNumber(tx, this.orgId, 'expense');
      const e = await this.repo(tx).insert({
          expenseNo, categoryId: input.categoryId, supplierId: input.supplierId ?? null, payeeName: input.payeeName ?? null,
          expenseDate: input.expenseDate, dueDate: input.dueDate ?? null, description: input.description, reference: input.reference ?? null,
          currency: c.currency, exchangeRate: c.rate, taxCodeId: input.taxCodeId ?? null, taxRate: c.taxRate, withholdingRuleId: input.withholdingRuleId ?? null,
          withholdingAmount: c.withholding, subtotal: c.subtotal, taxAmount: c.tax, total: c.total, totalBase: toMoney(round(mul(c.total, c.rate), 4)),
          balanceDue: c.payable, status: input.submit ? 'pending_approval' : 'draft', createdBy: this.scope.tenant.userId,
        });
      await audit(tx, this.scope, { action: 'expense.created', entityType: 'expense', entityId: e.id, summary: `Expense ${expenseNo}: ${input.description} (${c.total} ${c.currency})` });
      if (input.payNow) {
        if (!can(this.scope.tenant, 'expenses.approve') || !can(this.scope.tenant, 'expenses.pay')) throw new ForbiddenError('Paying on the spot requires approval and payment permissions');
        if ((await this.approveInTx(tx, e.id)) !== 'approved') throw new BusinessRuleError('This expense needs a second approver, so it cannot be paid on the spot');
        const fresh = await this.lock(tx, e.id);
        await this.payInTx(tx, fresh, { paymentDate: input.payNow.paymentDate ?? input.expenseDate, cashAccountId: input.payNow.cashAccountId, amount: fresh.balanceDue });
      }
      return e.id;
    });
    return this.get(id);
  }

  async update(id: string, input: ExpenseInput) {
    await this.scope.db.transaction(async (tx) => {
      const e = await this.lock(tx, id);
      if (!['draft', 'pending_approval', 'rejected'].includes(e.status)) throw new BusinessRuleError('Approved expenses cannot be edited; void and re-enter instead');
      const c = await this.compute(tx, input);
      await this.repo(tx).update(id, {
        categoryId: input.categoryId, supplierId: input.supplierId ?? null, payeeName: input.payeeName ?? null, expenseDate: input.expenseDate, dueDate: input.dueDate ?? null,
        description: input.description, reference: input.reference ?? null, currency: c.currency, exchangeRate: c.rate, taxCodeId: input.taxCodeId ?? null, taxRate: c.taxRate,
        withholdingRuleId: input.withholdingRuleId ?? null, withholdingAmount: c.withholding, subtotal: c.subtotal, taxAmount: c.tax, total: c.total,
        totalBase: toMoney(round(mul(c.total, c.rate), 4)), balanceDue: c.payable, status: input.submit ? 'pending_approval' : 'draft', rejectionReason: null,
        // An edited expense is a different expense: any first approval no longer applies.
        firstApprovedBy: null, firstApprovedAt: null,
      });
      await audit(tx, this.scope, { action: 'expense.updated', entityType: 'expense', entityId: id, summary: `Expense ${e.expenseNo} updated` });
    });
    return this.get(id);
  }

  private async approveInTx(tx: DbExecutor, id: string) {
    const e = await this.lock(tx, id);
    if (e.status === 'approved') throw new ConflictError('This expense is already approved');
    if (!['draft', 'pending_approval'].includes(e.status)) throw new BusinessRuleError(`A ${e.status} expense cannot be approved`);
    const repo = this.repo(tx);
    const policy = await repo.approvalPolicy();
    const me = this.scope.tenant.userId;
    // Segregation of duties (audit F-12, Phase 8). Self-approval: staff up to the configured limit; the
    // owner always under the 'allowed' policy. Under 'sole_approver_only' nobody approves their own
    // expense while someone else can — a sole owner still can. Every self-approval is flagged.
    const selfApproval = e.createdBy === me;
    let selfNote = '';
    if (selfApproval) {
      if (policy.selfApprovalPolicy === 'sole_approver_only' && (await repo.otherApprovers([me])) > 0) {
        throw new ForbiddenError('Your business requires another approver for expenses you created. Ask another approver.');
      }
      if (this.scope.tenant.isOwner) selfNote = policy.selfApprovalPolicy === 'sole_approver_only' ? ' (self-approved by the owner as the sole approver)' : ' (self-approved by the owner)';
      else {
        const limit = policy.selfApprovalLimit;
        if (dec(e.totalBase).gt(limit)) {
          throw new ForbiddenError(dec(limit).gt(0) ? `You can approve your own expenses only up to ${toMoney(limit)}. Ask another approver.` : 'You cannot approve an expense you created. Ask another approver.');
        }
        selfNote = ` (self-approved within the ${toMoney(limit)} limit)`;
      }
    }
    // Second approval (Phase 8): at or above the threshold two different people approve. When nobody
    // else can approve (e.g. a sole owner) the second approval is waived and that is recorded.
    let secondNote = '';
    const threshold = policy.secondApprovalThreshold;
    if (threshold && dec(e.totalBase).gte(threshold)) {
      if (!e.firstApprovedBy) {
        if ((await repo.otherApprovers([me])) > 0) {
          await repo.update(id, { status: 'pending_approval', firstApprovedBy: me, firstApprovedAt: new Date(), selfApproved: e.selfApproved || selfApproval });
          await audit(tx, this.scope, {
            action: 'expense.first_approval', entityType: 'expense', entityId: id,
            summary: `Expense ${e.expenseNo} approved (1 of 2 — at or above the ${toMoney(threshold)} second-approval threshold)${selfNote}`,
            changes: { approvalLevel: 1, ...(selfApproval ? { selfApproval: true } : {}) },
          });
          return 'awaiting_second_approval' as const;
        }
        secondNote = ' (second approval waived: no other approver in this business)';
      } else {
        if (e.firstApprovedBy === me) throw new ForbiddenError('This expense needs a second approval by a different person');
        secondNote = ' (2 of 2)';
      }
    }
    const cat = await repo.findCategory(e.categoryId);
    const code = e.taxCodeId ? await repo.findTaxCode(e.taxCodeId) : null;
    const rate = e.exchangeRate;
    const base = (v: string) => toMoney(round(mul(v, rate), 4));
    const recoverable = code?.inputRecoverable !== false;
    const totalBase = base(e.total);
    const taxBase = recoverable ? base(e.taxAmount) : '0';
    const whtBase = base(e.withholdingAmount);
    const expenseBase = dec(totalBase).minus(taxBase);
    const whtRule = e.withholdingRuleId ? await repo.findWithholdingRule(e.withholdingRuleId) : null;
    const foreign = e.currency !== this.scope.tenant.organization.baseCurrency;
    const entry = await new PostingService(tx, this.scope).post({
      date: e.expenseDate, entryType: 'system', description: `Expense ${e.expenseNo}: ${e.description}`,
      source: { type: 'expense', id: e.id, event: 'approved', ref: e.expenseNo },
      lines: [
        { account: { id: cat!.accountId }, amount: expenseBase, description: e.description },
        { account: code?.inputAccountId ? { id: code.inputAccountId } : { key: 'input_vat' }, amount: taxBase, taxCodeId: e.taxCodeId, description: 'Input VAT' },
        { account: { key: 'accounts_payable' }, amount: neg(dec(totalBase).minus(whtBase)), partyType: e.supplierId ? 'supplier' : null, partyId: e.supplierId, currency: e.currency, exchangeRate: rate, foreignAmount: foreign ? neg(e.balanceDue) : undefined, description: e.payeeName ?? 'Expense payable' },
        { account: whtRule?.payableAccountId ? { id: whtRule.payableAccountId } : { key: 'withholding_tax_payable' }, amount: neg(whtBase), description: 'Withholding tax' },
      ],
    });
    await repo.update(id, { status: 'approved', approvedBy: me, approvedAt: new Date(), journalEntryId: entry?.id ?? null, selfApproved: e.selfApproved || selfApproval });
    const changes = { ...(selfApproval ? { selfApproval: true } : {}), ...(secondNote ? { approvalLevel: secondNote.includes('waived') ? 'second_waived_sole_approver' : 2, firstApprovedBy: e.firstApprovedBy } : {}) };
    await audit(tx, this.scope, { action: 'expense.approved', entityType: 'expense', entityId: id, summary: `Expense ${e.expenseNo} approved${secondNote}${selfNote}`, ...(Object.keys(changes).length ? { changes } : {}) });
    return 'approved' as const;
  }

  async decide(id: string, decision: 'approve' | 'reject', reason?: string | null) {
    await this.scope.db.transaction(async (tx) => {
      if (decision === 'approve') {
        await this.approveInTx(tx, id);
        return;
      }
      const e = await this.lock(tx, id);
      if (e.status !== 'pending_approval') throw new BusinessRuleError('Only expenses awaiting approval can be rejected');
      if (!reason) throw new BusinessRuleError('Give a reason for rejecting');
      await this.repo(tx).update(id, { status: 'rejected', rejectionReason: reason, firstApprovedBy: null, firstApprovedAt: null });
      await audit(tx, this.scope, { action: 'expense.rejected', entityType: 'expense', entityId: id, summary: `Expense ${e.expenseNo} rejected: ${reason}` });
    });
    return this.get(id);
  }

  private async payInTx(tx: DbExecutor, e: typeof tables.expenses.$inferSelect, input: { paymentDate: string; cashAccountId: string; amount: string; exchangeRate?: string; reference?: string | null }) {
    if (e.status !== 'approved') throw new BusinessRuleError('Approve the expense before paying it');
    await recordBillPayment(tx, this.scope, { type: 'expense', id: e.id, no: e.expenseNo, supplierId: e.supplierId, currency: e.currency, exchangeRate: e.exchangeRate, balanceDue: e.balanceDue }, input);
    const amountPaid = toMoney(dec(e.amountPaid).plus(input.amount));
    await this.repo(tx).update(e.id, { amountPaid, balanceDue: toMoney(dec(e.balanceDue).minus(input.amount)), paymentStatus: paymentStatus(toMoney(sub(e.total, e.withholdingAmount)), amountPaid) });
    await audit(tx, this.scope, { action: 'expense.paid', entityType: 'expense', entityId: e.id, summary: `Paid ${input.amount} ${e.currency} on ${e.expenseNo}` });
  }

  async pay(id: string, input: { paymentDate: string; cashAccountId: string; amount: string; exchangeRate?: string; reference?: string | null }) {
    await this.scope.db.transaction(async (tx) => this.payInTx(tx, await this.lock(tx, id), input));
    return this.get(id);
  }

  async void(id: string, reason: string) {
    await this.scope.db.transaction(async (tx) => {
      const e = await this.lock(tx, id);
      if (e.status === 'void') throw new ConflictError('Already void');
      if (dec(e.amountPaid).gt(0)) throw new BusinessRuleError('Paid expenses cannot be voided');
      if (e.status === 'approved') {
        await new PostingService(tx, this.scope).reverseSource({ type: 'expense', id, event: 'approved' }, 'voided', toBusinessDate(new Date(), this.scope.tenant.organization.timezone), `Void of expense ${e.expenseNo}: ${reason}`);
      }
      await this.repo(tx).update(id, { status: 'void', balanceDue: '0', rejectionReason: reason });
      await audit(tx, this.scope, { action: 'expense.voided', entityType: 'expense', entityId: id, summary: `Expense ${e.expenseNo} voided: ${reason}` });
    });
    return this.get(id);
  }

  list(q: ExpenseListQuery) {
    return this.repo().list(q);
  }

  get(id: string) {
    return this.repo().detail(id);
  }

  // Categories ---------------------------------------------------------
  categories() {
    return this.repo().categories();
  }

  async saveCategory(input: { name: string; accountId: string; description?: string | null; active: boolean }, id?: string) {
    return this.scope.db.transaction(async (tx) => {
      const acc = await this.repo(tx).findAccount(input.accountId);
      if (!acc || !acc.isPostable || !['expense', 'cogs', 'other_expense'].includes(acc.accountType)) throw new BusinessRuleError('Choose a postable expense account');
      const row = await this.repo(tx).saveCategory(input, id);
      if (!row) throw new NotFoundError('Expense category');
      await audit(tx, this.scope, { action: id ? 'expense_category.updated' : 'expense_category.created', entityType: 'expense_category', entityId: row.id, summary: `Expense category "${row.name}" saved` });
      return row;
    });
  }

  // Recurring ----------------------------------------------------------
  listRecurring() {
    return this.repo().recurring();
  }

  async saveRecurring(input: { name: string; categoryId: string; supplierId?: string | null; payeeName?: string | null; amount: string; currency?: string; taxCodeId?: string | null; frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly'; startDate: string; endDate?: string | null; dueDays: number; active: boolean }, id?: string) {
    return this.scope.db.transaction(async (tx) => {
      const values = { ...input, currency: input.currency ?? this.scope.tenant.organization.baseCurrency, amount: toMoney(input.amount), supplierId: input.supplierId ?? null, payeeName: input.payeeName ?? null, taxCodeId: input.taxCodeId ?? null, endDate: input.endDate ?? null };
      const row = await this.repo(tx).saveRecurring(id ? values : { ...values, nextRunDate: input.startDate, createdBy: this.scope.tenant.userId }, id);
      if (!row) throw new NotFoundError('Recurring expense');
      await audit(tx, this.scope, { action: 'recurring_expense.saved', entityType: 'recurring_expense', entityId: row.id, summary: `Recurring expense "${row.name}" (${row.frequency}) saved` });
      return row;
    });
  }

  /** Create due expenses from recurring templates (scheduled job and manual trigger). Idempotent per template+date. */
  async generateDue(today = toBusinessDate(new Date(), this.scope.tenant.organization.timezone)) {
    const due = await this.repo().dueRecurring(today);
    let created = 0;
    for (const r of due) {
      let run = r.nextRunDate;
      while (run <= today && (!r.endDate || run <= r.endDate)) {
        await this.scope.db.transaction(async (tx) => {
          if (await this.repo(tx).existsForRecurringRun(r.id, run)) return;
          const expenseNo = await nextDocumentNumber(tx, this.orgId, 'expense');
          const c = await this.compute(tx, { categoryId: r.categoryId, supplierId: r.supplierId, payeeName: r.payeeName, expenseDate: run, description: r.name, currency: r.currency, amount: r.amount, amountIncludesTax: false, taxCodeId: r.taxCodeId, submit: true });
          await this.repo(tx).insert({
            expenseNo, categoryId: r.categoryId, supplierId: r.supplierId, payeeName: r.payeeName, expenseDate: run, dueDate: addDays(run, r.dueDays),
            description: r.name, currency: c.currency, exchangeRate: c.rate, taxCodeId: r.taxCodeId, taxRate: c.taxRate, subtotal: c.subtotal, taxAmount: c.tax, total: c.total,
            totalBase: toMoney(round(mul(c.total, c.rate), 4)), balanceDue: c.payable, status: 'pending_approval', recurringExpenseId: r.id, createdBy: r.createdBy,
          });
          created++;
        });
        run = nextRun(run, r.frequency);
      }
      await this.repo().saveRecurring({ nextRunDate: run, lastGeneratedAt: new Date(), active: !r.endDate || run <= r.endDate }, r.id);
    }
    return { created };
  }
}

export function nextRun(date: string, frequency: 'weekly' | 'monthly' | 'quarterly' | 'yearly'): string {
  if (frequency === 'weekly') return addDays(date, 7);
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const months = frequency === 'monthly' ? 1 : frequency === 'quarterly' ? 3 : 12;
  const target = new Date(Date.UTC(y, m - 1 + months, 1));
  const last = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(d, last));
  return target.toISOString().slice(0, 10);
}
