import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, NotFoundError, addDays, dec, sum, toMoney } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { PostingService } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import {
  monthBounds, prepaymentAmount, prepaymentApplicability, prepaymentDueDate, ruleInForce, settleAnnualTax, taxableRanges,
  type CreditLot, type IncomeTaxExemption, type IncomeTaxRule,
} from '../domain/income-tax';
import { IncomeTaxRepository } from '../infrastructure/income-tax-repository';
import { TaxRepository } from '../infrastructure/tax-repository';
import type { SourceReference } from '@bms/database/schema';

type RuleRow = Awaited<ReturnType<IncomeTaxRepository['rules']>>[number];
const asRule = (r: RuleRow): IncomeTaxRule => ({ ...r, applicableClasses: r.applicableClasses as string[], applicableRegimes: r.applicableRegimes as string[] });

/**
 * Monthly prepayment of tax on income (PToI) and the annual tax-on-income settlement (Phase 8, F-13).
 *
 * Accounting: a prepayment is a tax credit (asset), not an operating expense.
 *   record  — Dr Prepaid tax on income (1440)        / Cr PToI payable (2251)
 *   pay     — Dr PToI payable (2251)                  / Cr cash or bank
 *   settle  — Dr Tax on income expense (7900) [tax due + expired credit]
 *             / Cr Prepaid tax on income (1440) [credit applied + expired] / Cr Tax on profit payable (2250) [balance]
 * Unused credit stays in 1440 and is carried forward as FIFO lots by year of origin.
 */
export class IncomeTaxService {
  constructor(private readonly scope: ServiceScope) {}

  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private get currency() {
    return this.scope.tenant.organization.baseCurrency;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new IncomeTaxRepository(db, this.orgId);
  }

  private async profile(db: DbExecutor) {
    const p = await new TaxRepository(db, this.orgId).profile();
    if (!p) throw new BusinessRuleError('Tax settings are not initialized');
    return p;
  }

  async overview() {
    const repo = this.repo();
    const [profile, rules, exemptions, prepayments, settlements] = await Promise.all([this.profile(this.scope.db), repo.rules(), repo.exemptions(), repo.prepayments(), repo.settlements()]);
    return {
      profile: {
        taxpayerClass: profile.taxpayerClass, incomeTaxRegime: profile.incomeTaxRegime, prepaymentEnabled: profile.prepaymentEnabled, prepaymentEnabledFrom: profile.prepaymentEnabledFrom,
        qualifiedInvestmentProject: profile.qualifiedInvestmentProject, qipReference: profile.qipReference, subjectToMinimumTax: profile.subjectToMinimumTax,
      },
      rules, exemptions, prepayments, settlements,
      credit: await this.creditPosition(this.scope.db, settlements[0] ?? null, prepayments),
      disclaimer: 'Working calculation from configured rules pending Cambodian tax-adviser verification — not a GDT filing and not a claim of tax compliance.',
    };
  }

  /**
   * Reconciliation of the prepaid-tax credit: what the settlements and prepayments say should be in
   * the prepaid asset account, against the ledger balance of that account.
   */
  private async creditPosition(db: DbExecutor, last: { taxYear: number; creditLots: CreditLot[] } | null, prepayments: { periodMonth: string; status: string; amount: string }[]) {
    const after = prepayments.filter((p) => (p.status === 'recorded' || p.status === 'paid') && (!last || Number(p.periodMonth.slice(0, 4)) > last.taxYear));
    const lots = last?.creditLots ?? [];
    const expected = toMoney(sum([...lots.map((l) => l.amount), ...after.map((p) => p.amount)]));
    const ledger = toMoney(await this.repo(db).prepaidTaxBalance('9999-12-31'));
    return {
      carriedForwardLots: lots,
      carriedForward: toMoney(sum(lots.map((l) => l.amount))),
      prepaymentsSinceLastSettlement: toMoney(sum(after.map((p) => p.amount))),
      expectedPrepaidBalance: expected,
      ledgerPrepaidBalance: ledger,
      reconciled: dec(expected).eq(ledger),
    };
  }

  async updateProfile(input: { incomeTaxRegime: 'self_assessment' | 'exempt_entity'; prepaymentEnabled: boolean; prepaymentEnabledFrom?: string | null; qualifiedInvestmentProject: boolean; qipReference?: string | null; subjectToMinimumTax: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const before = await this.profile(tx);
      const values = {
        incomeTaxRegime: input.incomeTaxRegime, prepaymentEnabled: input.prepaymentEnabled,
        prepaymentEnabledFrom: input.prepaymentEnabled ? (input.prepaymentEnabledFrom ?? null) : before.prepaymentEnabledFrom,
        qualifiedInvestmentProject: input.qualifiedInvestmentProject, qipReference: input.qipReference ?? null, subjectToMinimumTax: input.subjectToMinimumTax,
      };
      await new TaxRepository(tx, this.orgId).saveProfile(values as Parameters<TaxRepository['saveProfile']>[0]);
      await audit(tx, this.scope, {
        action: 'tax.income_tax_profile_updated', entityType: 'tax_profile', entityId: this.orgId,
        summary: `Income tax profile updated (prepayment ${input.prepaymentEnabled ? `enabled from ${values.prepaymentEnabledFrom}` : 'disabled'})`,
        changes: diff(before as unknown as Record<string, unknown>, values),
      });
      return values;
    });
  }

  /** Add a rule version going forward; the previous open version of the kind ends the day before. History is never overwritten. */
  async addRule(input: {
    kind: 'prepayment' | 'minimum_tax'; name: string; rate: string; paymentDueDay?: number | null; applicableClasses?: ('small' | 'medium' | 'large' | 'unregistered')[];
    applicableRegimes?: ('self_assessment' | 'exempt_entity')[]; creditCarryForwardYears?: number | null; creditableAgainstMinimumTax?: boolean; effectiveFrom: string;
    legalReference: string; sourceReferences?: SourceReference[]; notes?: string | null;
  }) {
    if (input.kind === 'prepayment' && !input.paymentDueDay) throw new BusinessRuleError('A prepayment rule needs a payment due day');
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const same = (await repo.rules()).filter((r) => r.kind === input.kind);
      if (same.some((r) => r.effectiveFrom >= input.effectiveFrom)) throw new BusinessRuleError('A rule version already starts on or after this date. Versions can only be added going forward.');
      const prev = same.find((r) => !r.effectiveTo);
      if (prev) await repo.closeRule(prev.id, addDays(input.effectiveFrom, -1));
      const row = await repo.insertRule({
        ...input, paymentDueDay: input.paymentDueDay ?? null, creditCarryForwardYears: input.creditCarryForwardYears ?? null,
        ...(input.applicableClasses ? { applicableClasses: input.applicableClasses } : prev ? { applicableClasses: prev.applicableClasses } : {}),
        ...(input.applicableRegimes ? { applicableRegimes: input.applicableRegimes } : prev ? { applicableRegimes: prev.applicableRegimes } : {}),
        sourceReferences: input.sourceReferences ?? [], notes: input.notes ?? null, verificationStatus: 'pending_adviser_verification', createdBy: this.scope.tenant.userId,
      });
      await audit(tx, this.scope, {
        action: 'tax.income_tax_rule_added', entityType: 'income_tax_rule', entityId: row.id,
        summary: `${input.kind === 'prepayment' ? 'Prepayment of tax on income' : 'Minimum tax'}: ${input.rate}% from ${input.effectiveFrom}${prev ? ` (was ${prev.rate}%)` : ''}`,
        changes: { previous: prev ? { id: prev.id, rate: prev.rate, effectiveTo: addDays(input.effectiveFrom, -1) } : null, added: row },
      });
      return row;
    });
  }

  async addExemption(input: { kind: 'qip_tax_holiday' | 'statutory_exemption'; description: string; reference?: string | null; effectiveFrom: string; effectiveTo?: string | null; exemptsPrepayment: boolean; exemptsMinimumTax: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      // Exemptions change what recorded months owed; they may not reach back over a recorded month.
      const recorded = (await this.repo(tx).prepayments()).filter((p) => p.status !== 'calculated' && p.status !== 'exempt' && (!input.effectiveTo || p.periodMonth <= input.effectiveTo) && monthBounds(p.periodMonth.slice(0, 7)).to >= input.effectiveFrom);
      if (input.exemptsPrepayment && recorded.length) throw new BusinessRuleError(`Prepayments are already recorded for ${recorded.map((p) => p.periodMonth.slice(0, 7)).join(', ')}; correct those with your adviser first`);
      const row = await this.repo(tx).insertExemption({ ...input, reference: input.reference ?? null, effectiveTo: input.effectiveTo ?? null, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'tax.income_tax_exemption_added', entityType: 'income_tax_exemption', entityId: row.id, summary: `${input.kind === 'qip_tax_holiday' ? 'QIP tax holiday' : 'Exemption'} ${input.effectiveFrom} – ${input.effectiveTo ?? 'open'}`, changes: { added: row } });
      return row;
    });
  }

  /** Calculate (or recalculate) a month. Only months not yet recorded can be recalculated. */
  async calculatePrepayment(month: string) {
    return this.scope.db.transaction(async (tx) => {
      const { row, existed } = await this.computeAndStore(tx, month);
      await audit(tx, this.scope, { action: existed ? 'tax.prepayment_recalculated' : 'tax.prepayment_calculated', entityType: 'income_tax_prepayment', entityId: row.id, summary: `Prepayment of tax on income ${month}: ${row.amount} on turnover ${row.turnoverBase}` });
      return row;
    });
  }

  private async computeAndStore(tx: DbExecutor, month: string) {
    const repo = this.repo(tx);
    const { from, to } = monthBounds(month);
    const [profile, rules, exemptions] = await Promise.all([this.profile(tx), repo.rules(), repo.exemptions()]);
    const rule = ruleInForce(rules.map(asRule), 'prepayment', to);
    const reason = prepaymentApplicability(profile, rule, month);
    if (reason) throw new BusinessRuleError(reason);
    const existing = await repo.prepaymentForMonth(from);
    if (existing && existing.status !== 'calculated' && existing.status !== 'exempt') throw new ConflictError(`The prepayment for ${month} is already ${existing.status}`);
    const { ranges, exemptDays } = taxableRanges(from, to, exemptions as IncomeTaxExemption[], 'exemptsPrepayment');
    const parts = await Promise.all(ranges.map((r) => repo.turnover(r.from, r.to)));
    const salesNet = toMoney(sum(parts.map((p) => p.salesNet)));
    const otherTaxes = toMoney(sum(parts.map((p) => p.otherTaxes)));
    const otherRevenue = toMoney(sum(parts.map((p) => p.otherRevenue)));
    const { turnoverBase, amount } = prepaymentAmount({ salesNet, otherTaxes, otherRevenue, rate: rule!.rate, currency: this.currency });
    const values = {
      periodMonth: from, ruleId: rule!.id, rate: rule!.rate, turnoverBase, salesNet, otherTaxes, otherRevenue, exemptDays, amount,
      dueDate: prepaymentDueDate(month, rule!.paymentDueDay!), status: (ranges.length ? 'calculated' : 'exempt') as 'calculated' | 'exempt', calculatedBy: this.scope.tenant.userId,
    };
    const row = existing ? await repo.updatePrepayment(existing.id, values) : await repo.insertPrepayment(values);
    return { row, existed: !!existing };
  }

  /** Recalculate from the books and post the liability: Dr prepaid tax on income / Cr PToI payable. */
  async recordPrepayment(id: string, input: { postingDate?: string } = {}) {
    return this.scope.db.transaction(async (tx) => {
      const current = await this.repo(tx).prepayment(id, { lock: true });
      if (!current) throw new NotFoundError('Prepayment');
      if (current.status === 'exempt') throw new BusinessRuleError('This month is fully exempt; there is nothing to record');
      if (current.status !== 'calculated') throw new ConflictError(`The prepayment is already ${current.status}`);
      const month = current.periodMonth.slice(0, 7);
      const { row } = await this.computeAndStore(tx, month); // never record stale figures
      const date = input.postingDate ?? monthBounds(month).to;
      const entry = dec(row.amount).gt(0)
        ? await new PostingService(tx, this.scope).post({
            date, entryType: 'system', description: `Prepayment of tax on income ${month}`,
            source: { type: 'income_tax_prepayment', id: row.id, event: 'recorded', ref: month },
            lines: [
              { account: { key: 'income_tax_prepaid' }, amount: row.amount, description: `Prepaid tax on income ${month}` },
              { account: { key: 'income_tax_prepayment_payable' }, amount: dec(row.amount).neg(), description: `PToI payable ${month} (due ${row.dueDate})` },
            ],
          })
        : null;
      const updated = await this.repo(tx).updatePrepayment(row.id, { status: dec(row.amount).gt(0) ? 'recorded' : 'paid', recordEntryId: entry?.id ?? null });
      await audit(tx, this.scope, {
        action: 'tax.prepayment_recorded', entityType: 'income_tax_prepayment', entityId: row.id,
        summary: `Recorded prepayment of tax on income ${month}: ${row.amount}`,
        changes: current.amount !== row.amount ? { amount: { from: current.amount, to: row.amount }, turnoverBase: { from: current.turnoverBase, to: row.turnoverBase } } : null,
      });
      return updated;
    });
  }

  /** Pay a recorded prepayment from a cash or bank account in the base currency: Dr PToI payable / Cr cash. */
  async payPrepayment(id: string, input: { cashAccountId: string; paymentDate: string; reference?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const p = await this.repo(tx).prepayment(id, { lock: true });
      if (!p) throw new NotFoundError('Prepayment');
      if (p.status !== 'recorded') throw new ConflictError(p.status === 'paid' ? 'The prepayment is already paid' : 'Record the prepayment before paying it');
      const cash = await loadCashAccount(tx, this.orgId, input.cashAccountId);
      if (cash.currency !== this.currency) throw new BusinessRuleError(`Pay tax from a ${this.currency} account`);
      const month = p.periodMonth.slice(0, 7);
      const entry = await new PostingService(tx, this.scope).post({
        date: input.paymentDate, entryType: 'system', description: `Payment of prepayment of tax on income ${month}`,
        source: { type: 'income_tax_prepayment', id: p.id, event: 'paid', ref: input.reference ?? month },
        lines: [
          { account: { key: 'income_tax_prepayment_payable' }, amount: p.amount },
          { account: { id: cash.ledgerAccountId }, amount: dec(p.amount).neg() },
        ],
      });
      const updated = await this.repo(tx).updatePrepayment(p.id, { status: 'paid', paymentEntryId: entry?.id ?? null, paymentDate: input.paymentDate, paymentReference: input.reference ?? null });
      await audit(tx, this.scope, { action: 'tax.prepayment_paid', entityType: 'income_tax_prepayment', entityId: p.id, summary: `Paid prepayment of tax on income ${month}: ${p.amount}${input.paymentDate > p.dueDate ? ` (after the ${p.dueDate} deadline)` : ''}` });
      return updated;
    });
  }

  /** Annual settlement: credit the year's paid prepayments and brought-forward credit; post the result. */
  async settleYear(input: { taxYear: number; taxOnIncome: string; postingDate?: string; notes?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const year = input.taxYear;
      const yearStart = `${year}-01-01`, yearEnd = `${year}-12-31`;
      if (await repo.settlementFor(year)) throw new ConflictError(`${year} is already settled`);
      if (await repo.latestSettlementAfter(year)) throw new BusinessRuleError(`A later year is already settled; ${year} can no longer be settled`);
      const [profile, rules, exemptions, months, last] = await Promise.all([this.profile(tx), repo.rules(), repo.exemptions(), repo.prepaymentsBetween(yearStart, `${year}-12-01`), repo.latestSettlementBefore(year)]);
      const open = months.filter((m) => m.status === 'calculated' || m.status === 'recorded');
      if (open.length) throw new BusinessRuleError(`Record and pay the prepayments for ${open.map((m) => m.periodMonth.slice(0, 7)).join(', ')} before settling ${year}`);
      const unsettled = (await repo.paidPrepaymentsBefore(yearStart)).filter((p) => !last || Number(p.periodMonth.slice(0, 4)) > last.taxYear);
      if (unsettled.length) throw new BusinessRuleError(`Settle ${unsettled[0]!.periodMonth.slice(0, 4)} first: it has paid prepayments that no settlement has credited`);

      const { ranges } = taxableRanges(yearStart, yearEnd, exemptions as IncomeTaxExemption[], 'exemptsMinimumTax');
      const parts = await Promise.all(ranges.map((r) => repo.turnover(r.from, r.to)));
      const turnover = toMoney(sum(parts.flatMap((p) => [p.salesNet, p.otherTaxes, p.otherRevenue])));
      const ruleRows = rules.map(asRule);
      const minimumTaxRule = ruleInForce(ruleRows, 'minimum_tax', yearEnd);
      const prepaymentRule = ruleInForce(ruleRows, 'prepayment', yearEnd);
      const result = settleAnnualTax({
        taxYear: year, currency: this.currency, turnover, taxOnIncome: input.taxOnIncome, minimumTaxRule, subjectToMinimumTax: profile.subjectToMinimumTax,
        minimumTaxExempt: ranges.length === 0, prepaymentRule, prepaymentsPaid: sum(months.filter((m) => m.status === 'paid').map((m) => m.amount)), broughtForward: last?.creditLots ?? [],
      });
      const postingDate = input.postingDate ?? yearEnd;
      const row = await repo.insertSettlement({
        taxYear: year, turnover, taxOnIncome: result.taxOnIncome, minimumTaxRate: profile.subjectToMinimumTax ? (minimumTaxRule?.rate ?? null) : null, minimumTax: result.minimumTax,
        taxDue: result.taxDue, prepaymentsPaid: toMoney(sum(months.filter((m) => m.status === 'paid').map((m) => m.amount))), creditBroughtForward: result.creditBroughtForward,
        creditExpired: result.creditExpired, creditApplied: result.creditApplied, balancePayable: result.balancePayable, creditCarriedForward: result.creditCarriedForward,
        creditLots: result.creditLots, postingDate, notes: input.notes ?? null, createdBy: this.scope.tenant.userId,
      });
      const entry = await new PostingService(tx, this.scope).post({
        date: postingDate, entryType: 'system', description: `Tax on income settlement ${year}`,
        source: { type: 'income_tax_settlement', id: row.id, event: 'posted', ref: String(year) },
        lines: [
          { account: { key: 'income_tax_expense' }, amount: result.taxDue, description: `Tax on income ${year}${result.minimumTaxBinds ? ' (minimum tax)' : ''}` },
          { account: { key: 'income_tax_prepaid' }, amount: dec(result.creditApplied).neg(), description: 'Prepayment credits applied' },
          { account: { key: 'income_tax_payable' }, amount: dec(result.balancePayable).neg(), description: `Balance of tax on income ${year}` },
          { account: { key: 'income_tax_expense' }, amount: result.creditExpired, description: 'Expired prepayment credit written off' },
          { account: { key: 'income_tax_prepaid' }, amount: dec(result.creditExpired).neg(), description: 'Expired prepayment credit' },
        ],
      });
      await repo.setSettlementEntry(row.id, entry?.id ?? null);
      await audit(tx, this.scope, {
        action: 'tax.income_tax_settled', entityType: 'income_tax_settlement', entityId: row.id,
        summary: `Tax on income ${year}: due ${result.taxDue}, credits applied ${result.creditApplied}, payable ${result.balancePayable}, carried forward ${result.creditCarriedForward}`,
      });
      return { ...row, journalEntryId: entry?.id ?? null, minimumTaxBinds: result.minimumTaxBinds };
    });
  }
}
