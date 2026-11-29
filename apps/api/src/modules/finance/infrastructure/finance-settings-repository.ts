import { eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';
import { rowsOf } from '../../../shared/sequences';

export class FinanceSettingsRepository extends TenantRepository {
  async get() {
    const [s] = await this.db.select().from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, this.organizationId));
    return s ?? null;
  }

  async update(values: Partial<Omit<typeof tables.financeSettings.$inferInsert, 'organizationId'>>) {
    await this.db.update(tables.financeSettings).set(values).where(eq(tables.financeSettings.organizationId, this.organizationId));
  }

  /** Whether any valued stock movement exists (a costing method change would then rewrite history). */
  async hasStockMovements() {
    const [r] = rowsOf<{ exists: boolean }>(await this.db.execute(sql`SELECT EXISTS (SELECT 1 FROM inventory_movements WHERE organization_id = ${this.organizationId}) AS exists`));
    return !!r?.exists;
  }
}
