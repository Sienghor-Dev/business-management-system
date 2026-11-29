import { and, desc, eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

export class ExchangeRateRepository extends TenantRepository {
  list(limit = 200) {
    return this.db.select().from(tables.exchangeRates).where(eq(tables.exchangeRates.organizationId, this.organizationId)).orderBy(desc(tables.exchangeRates.rateDate)).limit(limit);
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
