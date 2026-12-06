import { and, count, eq, sql, type AnyColumn } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

type OrgValues = Partial<typeof tables.organizations.$inferInsert>;
type SettingsValues = Partial<typeof tables.organizationSettings.$inferInsert>;
type LocationValues = Omit<typeof tables.locations.$inferInsert, 'organizationId'>;

/** The organization record, its settings and its locations. */
export class OrganizationRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async organization(opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(tables.organizations).where(eq(tables.organizations.id, this.org));
    const [o] = opts.lock ? await q.for('update') : await q;
    return o!;
  }

  async settings() {
    const [s] = await this.db.select().from(tables.organizationSettings).where(eq(tables.organizationSettings.organizationId, this.org));
    return s ?? null;
  }

  async updateOrganization(values: OrgValues) {
    await this.db.update(tables.organizations).set(values).where(eq(tables.organizations.id, this.org));
  }

  async updateSettings(values: SettingsValues) {
    await this.db.update(tables.organizationSettings).set(values).where(eq(tables.organizationSettings.organizationId, this.org));
  }

  /**
   * Whether any monetary or dated activity exists: sales, stock movements (incl. opening stock),
   * journal entries, purchases or expenses. Base currency and timezone are fixed after that (audit F-17).
   */
  async hasTransactions() {
    for (const t of [tables.sales, tables.inventoryMovements, tables.journalEntries, tables.purchases, tables.expenses] as const) {
      const [r] = await this.db.select({ value: count() }).from(t).where(eq(t.organizationId, this.org));
      if ((r?.value ?? 0) > 0) return true;
    }
    return false;
  }

  /**
   * The first kind of recorded activity that fixes the base currency for good, or null. Broader than
   * hasTransactions(): an open register's float and draft payroll runs are amounts in the old currency too.
   */
  async currencyLockingActivity(): Promise<string | null> {
    const checks = [
      [tables.sales, 'sales'], [tables.inventoryMovements, 'stock movements'], [tables.journalEntries, 'journal entries'], [tables.purchases, 'purchases'],
      [tables.expenses, 'expenses'], [tables.cashSessions, 'cash register sessions'], [tables.payrollRuns, 'payroll runs'],
    ] as const;
    for (const [t, label] of checks) {
      const [r] = await this.db.select({ value: count() }).from(t).where(eq(t.organizationId, this.org));
      if ((r?.value ?? 0) > 0) return label;
    }
    return null;
  }

  /** Amounts held in the base currency that a currency change must convert. */
  async baseCurrencyAmounts() {
    const n = async (q: Promise<{ value: number }[]>) => (await q)[0]?.value ?? 0;
    const p = tables.products, fs = tables.financeSettings, cu = tables.customers;
    const [products, limits, customers, openingLines, openingStock] = await Promise.all([
      n(this.db.select({ value: count() }).from(p).where(and(eq(p.organizationId, this.org), sql`((${p.sellingPrice} <> 0 AND ${p.currency} = (SELECT base_currency FROM organizations WHERE id = ${this.org})) OR coalesce(${p.lastPurchaseCost}, 0) <> 0)`))),
      n(this.db.select({ value: count() }).from(fs).where(and(eq(fs.organizationId, this.org), sql`(${fs.cashVarianceApprovalThreshold} <> 0 OR ${fs.expenseSelfApprovalLimit} <> 0 OR coalesce(${fs.expenseSecondApprovalThreshold}, 0) <> 0)`))),
      n(this.db.select({ value: count() }).from(cu).where(and(eq(cu.organizationId, this.org), sql`coalesce(${cu.creditLimit}, 0) <> 0`))),
      n(this.db.select({ value: count() }).from(tables.openingBalanceLines).where(eq(tables.openingBalanceLines.organizationId, this.org))),
      n(this.db.select({ value: count() }).from(tables.openingBalanceInventory).where(eq(tables.openingBalanceInventory.organizationId, this.org))),
    ]);
    return { products, approvalLimits: limits, customerCreditLimits: customers, openingBalanceLines: openingLines + openingStock };
  }

  /**
   * Re-denominate every stored base-currency amount: amount × num ÷ den, rounded to the new
   * currency's minor unit (unit costs keep 8 places). Only valid while no activity exists.
   */
  async rebaseAmounts(from: string, to: string, num: string, den: string, decimals: number) {
    const conv = (col: AnyColumn, places = decimals) => sql`round(${col} * ${num}::numeric / ${den}::numeric, ${places})`;
    const p = tables.products, fs = tables.financeSettings, cu = tables.customers, ol = tables.openingBalanceLines, oi = tables.openingBalanceInventory;
    // Prices listed in the old base currency are converted; prices deliberately in another currency (B4) keep it.
    await this.db.update(p).set({ sellingPrice: conv(p.sellingPrice), currency: to }).where(and(eq(p.organizationId, this.org), eq(p.currency, from)));
    await this.db.update(p).set({ lastPurchaseCost: conv(p.lastPurchaseCost) }).where(eq(p.organizationId, this.org));
    await this.db.update(fs).set({ cashVarianceApprovalThreshold: conv(fs.cashVarianceApprovalThreshold), expenseSelfApprovalLimit: conv(fs.expenseSelfApprovalLimit), expenseSecondApprovalThreshold: conv(fs.expenseSecondApprovalThreshold) }).where(eq(fs.organizationId, this.org));
    await this.db.update(cu).set({ creditLimit: conv(cu.creditLimit) }).where(eq(cu.organizationId, this.org));
    await this.db.update(ol).set({ debit: conv(ol.debit), credit: conv(ol.credit) }).where(eq(ol.organizationId, this.org));
    await this.db.update(oi).set({ unitCost: conv(oi.unitCost, 8) }).where(eq(oi.organizationId, this.org));
    // Cash and bank accounts that were in the base currency follow it (deliberately foreign ones keep theirs).
    await this.db.update(tables.cashAccounts).set({ currency: to }).where(and(eq(tables.cashAccounts.organizationId, this.org), eq(tables.cashAccounts.currency, from)));
  }

  async saveExchangeRate(values: { fromCurrency: string; toCurrency: string; rate: string; rateDate: string; createdBy: string }) {
    await this.db.insert(tables.exchangeRates).values({ ...values, organizationId: this.org })
      .onConflictDoUpdate({ target: [tables.exchangeRates.organizationId, tables.exchangeRates.fromCurrency, tables.exchangeRates.toCurrency, tables.exchangeRates.rateDate], set: { rate: values.rate } });
  }

  /** Re-denominate selling prices after the base currency is chosen during onboarding (no transactions exist yet). */
  async setProductCurrency(currency: string) {
    await this.db.update(tables.products).set({ currency }).where(eq(tables.products.organizationId, this.org));
  }

  locations() {
    return this.db.select().from(tables.locations).where(eq(tables.locations.organizationId, this.org)).orderBy(tables.locations.createdAt);
  }

  async findLocation(id: string) {
    const [l] = await this.db.select().from(tables.locations).where(and(eq(tables.locations.id, id), eq(tables.locations.organizationId, this.org)));
    return l ?? null;
  }

  async defaultLocation() {
    const [l] = await this.db.select().from(tables.locations).where(and(eq(tables.locations.organizationId, this.org), eq(tables.locations.isDefault, true))).limit(1);
    return l ?? null;
  }

  async activeLocationCount() {
    const [r] = await this.db.select({ value: count() }).from(tables.locations).where(and(eq(tables.locations.organizationId, this.org), eq(tables.locations.active, true)));
    return r?.value ?? 0;
  }

  async insertLocation(values: LocationValues) {
    const [l] = await this.db.insert(tables.locations).values({ ...values, organizationId: this.org }).returning();
    return l!;
  }

  async updateLocation(id: string, values: Partial<LocationValues>) {
    const [l] = await this.db.update(tables.locations).set(values).where(and(eq(tables.locations.id, id), eq(tables.locations.organizationId, this.org))).returning();
    return l!;
  }

  async renameDefaultLocation(name: string) {
    await this.db.update(tables.locations).set({ name }).where(and(eq(tables.locations.organizationId, this.org), eq(tables.locations.isDefault, true)));
  }
}

/** Writes that create a new business (before any tenant context exists). */
export class OrganizationProvisioningRepository {
  constructor(private readonly db: DbExecutor) {}

  async insertOrganization(values: { name: string; slug: string; createdBy: string }, theme: unknown) {
    const [org] = await this.db.insert(tables.organizations).values(values).returning();
    await this.db.insert(tables.organizationSettings).values({ organizationId: org!.id, theme: theme as never });
    return org!;
  }

  async insertLocation(values: typeof tables.locations.$inferInsert) {
    const [l] = await this.db.insert(tables.locations).values(values).returning();
    return l!;
  }

  async insertOwner(organizationId: string, userId: string, ownerRoleId: string) {
    const [m] = await this.db.insert(tables.organizationMembers).values({ organizationId, userId, isOwner: true, preferences: { colorMode: 'system' } }).returning();
    await this.db.insert(tables.memberRoles).values({ memberId: m!.id, roleId: ownerRoleId });
    return m!;
  }

  async insertUnits(organizationId: string, units: { code: string; name: string; allowFraction: boolean }[]) {
    await this.db.insert(tables.units).values(units.map((u) => ({ ...u, organizationId })));
  }

  async insertAuditLog(values: typeof tables.auditLogs.$inferInsert) {
    await this.db.insert(tables.auditLogs).values(values);
  }
}
