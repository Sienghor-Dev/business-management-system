import { and, asc, desc, eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

type ProfileValues = Omit<typeof tables.taxProfiles.$inferInsert, 'organizationId'>;

/** Tax profile, VAT codes with their effective-dated rates, withholding rules and salary tax configuration. */
export class TaxRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async profile() {
    const [p] = await this.db.select().from(tables.taxProfiles).where(eq(tables.taxProfiles.organizationId, this.org));
    return p ?? null;
  }

  async saveProfile(values: ProfileValues) {
    await this.db.insert(tables.taxProfiles).values({ ...values, organizationId: this.org }).onConflictDoUpdate({ target: tables.taxProfiles.organizationId, set: values });
  }

  codes() {
    return this.db.select().from(tables.taxCodes).where(eq(tables.taxCodes.organizationId, this.org)).orderBy(asc(tables.taxCodes.code));
  }

  async findCode(id: string) {
    const [c] = await this.db.select().from(tables.taxCodes).where(and(eq(tables.taxCodes.id, id), eq(tables.taxCodes.organizationId, this.org)));
    return c ?? null;
  }

  async insertCode(values: Omit<typeof tables.taxCodes.$inferInsert, 'organizationId'>) {
    const [c] = await this.db.insert(tables.taxCodes).values({ ...values, organizationId: this.org }).returning();
    return c!;
  }

  /** All rates (newest first), optionally for one code. */
  rates(taxCodeId?: string) {
    const r = tables.taxRates;
    return this.db.select().from(r).where(and(eq(r.organizationId, this.org), taxCodeId ? eq(r.taxCodeId, taxCodeId) : undefined)).orderBy(desc(r.effectiveFrom));
  }

  async insertRate(values: Omit<typeof tables.taxRates.$inferInsert, 'organizationId'>) {
    const [r] = await this.db.insert(tables.taxRates).values({ ...values, organizationId: this.org }).returning();
    return r!;
  }

  async closeRate(id: string, effectiveTo: string) {
    await this.db.update(tables.taxRates).set({ effectiveTo }).where(and(eq(tables.taxRates.id, id), eq(tables.taxRates.organizationId, this.org)));
  }

  withholdingRules() {
    return this.db.select().from(tables.withholdingTaxRules).where(eq(tables.withholdingTaxRules.organizationId, this.org)).orderBy(asc(tables.withholdingTaxRules.code));
  }

  salarySchemes() {
    return this.db.select().from(tables.salaryTaxSchemes).where(eq(tables.salaryTaxSchemes.organizationId, this.org)).orderBy(asc(tables.salaryTaxSchemes.code));
  }

  /** Brackets of this organization's salary tax schemes. */
  salaryBrackets() {
    return this.db
      .select({ b: tables.salaryTaxBrackets })
      .from(tables.salaryTaxBrackets)
      .innerJoin(tables.salaryTaxSchemes, eq(tables.salaryTaxSchemes.id, tables.salaryTaxBrackets.schemeId))
      .where(eq(tables.salaryTaxSchemes.organizationId, this.org))
      .orderBy(asc(tables.salaryTaxBrackets.sortOrder))
      .then((rows) => rows.map((r) => r.b));
  }

  contributionSchemes() {
    return this.db.select().from(tables.contributionSchemes).where(eq(tables.contributionSchemes.organizationId, this.org)).orderBy(asc(tables.contributionSchemes.code));
  }

  /** Ledger account currently mapped to a posting role (e.g. output_vat). */
  async mappedAccount(key: 'output_vat' | 'input_vat') {
    const [m] = await this.db.select().from(tables.accountMappings).where(and(eq(tables.accountMappings.organizationId, this.org), eq(tables.accountMappings.mappingKey, key)));
    return m?.accountId ?? null;
  }
}
