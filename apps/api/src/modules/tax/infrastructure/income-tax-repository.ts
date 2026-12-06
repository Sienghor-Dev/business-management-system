import { and, asc, desc, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';
import { rowsOf } from '../../../shared/sequences';

type RuleValues = Omit<typeof tables.incomeTaxRules.$inferInsert, 'organizationId'>;
type ExemptionValues = Omit<typeof tables.incomeTaxExemptions.$inferInsert, 'organizationId'>;
type PrepaymentValues = Omit<typeof tables.incomeTaxPrepayments.$inferInsert, 'organizationId'>;
type SettlementValues = Omit<typeof tables.incomeTaxSettlements.$inferInsert, 'organizationId'>;
type ContributionValues = Omit<typeof tables.contributionSchemes.$inferInsert, 'organizationId'>;

/** Income-tax rules, exemptions, monthly prepayments, annual settlements and NSSF scheme versions. */
export class IncomeTaxRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  rules() {
    return this.db.select().from(tables.incomeTaxRules).where(eq(tables.incomeTaxRules.organizationId, this.org)).orderBy(asc(tables.incomeTaxRules.kind), asc(tables.incomeTaxRules.effectiveFrom));
  }
  async insertRule(values: RuleValues) {
    const [r] = await this.db.insert(tables.incomeTaxRules).values({ ...values, organizationId: this.org }).returning();
    return r!;
  }
  async closeRule(id: string, effectiveTo: string) {
    await this.db.update(tables.incomeTaxRules).set({ effectiveTo }).where(and(eq(tables.incomeTaxRules.id, id), eq(tables.incomeTaxRules.organizationId, this.org)));
  }

  exemptions() {
    return this.db.select().from(tables.incomeTaxExemptions).where(eq(tables.incomeTaxExemptions.organizationId, this.org)).orderBy(asc(tables.incomeTaxExemptions.effectiveFrom));
  }
  async insertExemption(values: ExemptionValues) {
    const [e] = await this.db.insert(tables.incomeTaxExemptions).values({ ...values, organizationId: this.org }).returning();
    return e!;
  }

  prepayments() {
    return this.db.select().from(tables.incomeTaxPrepayments).where(eq(tables.incomeTaxPrepayments.organizationId, this.org)).orderBy(desc(tables.incomeTaxPrepayments.periodMonth));
  }
  async prepayment(id: string, opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(tables.incomeTaxPrepayments).where(and(eq(tables.incomeTaxPrepayments.id, id), eq(tables.incomeTaxPrepayments.organizationId, this.org)));
    const [p] = opts.lock ? await q.for('update') : await q;
    return p ?? null;
  }
  async prepaymentForMonth(periodMonth: string) {
    const [p] = await this.db.select().from(tables.incomeTaxPrepayments).where(and(eq(tables.incomeTaxPrepayments.organizationId, this.org), eq(tables.incomeTaxPrepayments.periodMonth, periodMonth))).for('update');
    return p ?? null;
  }
  async insertPrepayment(values: PrepaymentValues) {
    const [p] = await this.db.insert(tables.incomeTaxPrepayments).values({ ...values, organizationId: this.org }).returning();
    return p!;
  }
  async updatePrepayment(id: string, values: Partial<PrepaymentValues>) {
    const [p] = await this.db.update(tables.incomeTaxPrepayments).set(values).where(and(eq(tables.incomeTaxPrepayments.id, id), eq(tables.incomeTaxPrepayments.organizationId, this.org))).returning();
    return p!;
  }
  /** Prepayments of months in [from, to] (first-of-month dates). */
  prepaymentsBetween(from: string, to: string) {
    return this.db.select().from(tables.incomeTaxPrepayments).where(and(eq(tables.incomeTaxPrepayments.organizationId, this.org), gte(tables.incomeTaxPrepayments.periodMonth, from), lte(tables.incomeTaxPrepayments.periodMonth, to)));
  }
  /** Paid prepayments of months before a date that no settlement has credited yet (years without a settlement). */
  paidPrepaymentsBefore(date: string) {
    return this.db.select().from(tables.incomeTaxPrepayments).where(and(eq(tables.incomeTaxPrepayments.organizationId, this.org), lt(tables.incomeTaxPrepayments.periodMonth, date), inArray(tables.incomeTaxPrepayments.status, ['paid'])));
  }

  settlements() {
    return this.db.select().from(tables.incomeTaxSettlements).where(eq(tables.incomeTaxSettlements.organizationId, this.org)).orderBy(desc(tables.incomeTaxSettlements.taxYear));
  }
  async settlementFor(taxYear: number) {
    const [s] = await this.db.select().from(tables.incomeTaxSettlements).where(and(eq(tables.incomeTaxSettlements.organizationId, this.org), eq(tables.incomeTaxSettlements.taxYear, taxYear)));
    return s ?? null;
  }
  async latestSettlementBefore(taxYear: number) {
    const [s] = await this.db.select().from(tables.incomeTaxSettlements).where(and(eq(tables.incomeTaxSettlements.organizationId, this.org), lt(tables.incomeTaxSettlements.taxYear, taxYear))).orderBy(desc(tables.incomeTaxSettlements.taxYear)).limit(1);
    return s ?? null;
  }
  async latestSettlementAfter(taxYear: number) {
    const [s] = await this.db.select({ taxYear: tables.incomeTaxSettlements.taxYear }).from(tables.incomeTaxSettlements).where(and(eq(tables.incomeTaxSettlements.organizationId, this.org), gte(tables.incomeTaxSettlements.taxYear, taxYear))).limit(1);
    return s ?? null;
  }
  async insertSettlement(values: SettlementValues) {
    const [s] = await this.db.insert(tables.incomeTaxSettlements).values({ ...values, organizationId: this.org }).returning();
    return s!;
  }
  async setSettlementEntry(id: string, journalEntryId: string | null) {
    await this.db.update(tables.incomeTaxSettlements).set({ journalEntryId }).where(and(eq(tables.incomeTaxSettlements.id, id), eq(tables.incomeTaxSettlements.organizationId, this.org)));
  }

  /**
   * Turnover for the PToI base over [from, to] in the base currency:
   * net sales after discounts, less refunds dated in the range (VAT excluded: net_amount is ex-VAT);
   * taxes other than VAT charged on those lines; and revenue booked by manual/adjustment journals.
   */
  async turnover(from: string, to: string) {
    const org = this.org;
    const [row] = rowsOf<{ sales_net: string; other_taxes: string; other_revenue: string }>(
      await this.db.execute(sql`
        WITH lines AS (
          SELECT l.net_amount AS net, CASE WHEN t.tax_type IS NOT NULL AND t.tax_type <> 'vat' THEN l.tax_amount ELSE 0 END AS other_tax
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id LEFT JOIN tax_codes t ON t.id = l.tax_code_id
          WHERE s.organization_id = ${org} AND s.status = 'completed' AND s.business_date BETWEEN ${from} AND ${to}
          UNION ALL
          SELECT -rl.net_amount, CASE WHEN t.tax_type IS NOT NULL AND t.tax_type <> 'vat' THEN -rl.tax_amount ELSE 0 END
          FROM sale_refund_lines rl JOIN sale_refunds r ON r.id = rl.refund_id JOIN sale_lines sl ON sl.id = rl.sale_line_id LEFT JOIN tax_codes t ON t.id = sl.tax_code_id
          WHERE r.organization_id = ${org} AND r.business_date BETWEEN ${from} AND ${to}
        ), manual AS (
          SELECT coalesce(sum(l.credit - l.debit), 0) AS revenue
          FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id JOIN accounts a ON a.id = l.account_id
          WHERE l.organization_id = ${org} AND a.account_type = 'revenue' AND e.entry_type IN ('manual', 'adjustment') AND l.entry_date BETWEEN ${from} AND ${to}
        )
        SELECT coalesce(sum(net), 0)::text AS sales_net, coalesce(sum(other_tax), 0)::text AS other_taxes, (SELECT revenue FROM manual)::text AS other_revenue FROM lines`),
    );
    return { salesNet: row?.sales_net ?? '0', otherTaxes: row?.other_taxes ?? '0', otherRevenue: row?.other_revenue ?? '0' };
  }

  /** Balance of the mapped "prepaid tax on income" asset account (debit − credit) up to a date. */
  async prepaidTaxBalance(asOf: string) {
    const [row] = rowsOf<{ balance: string }>(
      await this.db.execute(sql`
        SELECT coalesce(sum(l.debit - l.credit), 0)::text AS balance
        FROM journal_lines l JOIN account_mappings m ON m.account_id = l.account_id AND m.organization_id = ${this.org} AND m.mapping_key = 'income_tax_prepaid'
        WHERE l.organization_id = ${this.org} AND l.entry_date <= ${asOf}`),
    );
    return row?.balance ?? '0';
  }

  // NSSF / contribution scheme versions ---------------------------------------
  async contribution(id: string) {
    const [c] = await this.db.select().from(tables.contributionSchemes).where(and(eq(tables.contributionSchemes.id, id), eq(tables.contributionSchemes.organizationId, this.org)));
    return c ?? null;
  }
  contributionVersions(code: string) {
    return this.db.select().from(tables.contributionSchemes).where(and(eq(tables.contributionSchemes.organizationId, this.org), eq(tables.contributionSchemes.code, code))).orderBy(desc(tables.contributionSchemes.effectiveFrom));
  }
  async insertContribution(values: ContributionValues) {
    const [c] = await this.db.insert(tables.contributionSchemes).values({ ...values, organizationId: this.org }).returning();
    return c!;
  }
  async updateContribution(id: string, values: Partial<ContributionValues>) {
    const [c] = await this.db.update(tables.contributionSchemes).set(values).where(and(eq(tables.contributionSchemes.id, id), eq(tables.contributionSchemes.organizationId, this.org))).returning();
    return c!;
  }
}
