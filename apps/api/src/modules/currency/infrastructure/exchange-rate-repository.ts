import { and, asc, desc, eq, lte, or } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

export class ExchangeRateRepository extends TenantRepository {
  list(limit = 200) {
    return this.db.select().from(tables.exchangeRates).where(eq(tables.exchangeRates.organizationId, this.organizationId)).orderBy(desc(tables.exchangeRates.rateDate)).limit(limit);
  }

  /** Saved rates between two currencies (either direction) up to a date, oldest first. */
  between(a: string, b: string, to: string) {
    const r = tables.exchangeRates;
    return this.db
      .select({ fromCurrency: r.fromCurrency, toCurrency: r.toCurrency, rate: r.rate, rateDate: r.rateDate })
      .from(r)
      .where(and(eq(r.organizationId, this.organizationId), lte(r.rateDate, to), or(and(eq(r.fromCurrency, a), eq(r.toCurrency, b)), and(eq(r.fromCurrency, b), eq(r.toCurrency, a)))))
      .orderBy(asc(r.rateDate));
  }

  /** One rate per currency pair and date: setting it again replaces the value. */
  async upsert(values: { fromCurrency: string; toCurrency: string; rate: string; rateDate: string; createdBy: string }) {
    const r = tables.exchangeRates;
    const [row] = await this.db
      .insert(r)
      .values({ ...values, organizationId: this.organizationId })
      .onConflictDoUpdate({ target: [r.organizationId, r.fromCurrency, r.toCurrency, r.rateDate], set: { rate: values.rate, createdBy: values.createdBy } })
      .returning();
    return row!;
  }

  async delete(id: string) {
    const [row] = await this.db.delete(tables.exchangeRates).where(and(eq(tables.exchangeRates.id, id), eq(tables.exchangeRates.organizationId, this.organizationId))).returning();
    return row ?? null;
  }
}
