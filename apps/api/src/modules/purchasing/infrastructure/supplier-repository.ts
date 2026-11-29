import { and, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { likePattern, TenantRepository } from '../../../shared/repository';

export type SupplierValues = Omit<typeof tables.suppliers.$inferInsert, 'organizationId' | 'id'>;
const camel = (r: Record<string, unknown>) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase()), v]));

export class SupplierRepository extends TenantRepository {
  /** Suppliers with outstanding payables (posted bills + approved expenses, in base currency). */
  async listWithBalances(search?: string) {
    const like = search ? likePattern(search) : null;
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT s.*, coalesce(p.due, 0)::text AS "balanceDue", coalesce(p.bills, 0)::int AS "openBills"
        FROM suppliers s
        LEFT JOIN LATERAL (
          SELECT sum(balance_due * exchange_rate) AS due, count(*) FILTER (WHERE balance_due > 0) AS bills FROM (
            SELECT balance_due, exchange_rate FROM purchases WHERE organization_id = s.organization_id AND supplier_id = s.id AND status = 'posted'
            UNION ALL SELECT balance_due, exchange_rate FROM expenses WHERE organization_id = s.organization_id AND supplier_id = s.id AND status = 'approved'
          ) x
        ) p ON true
        WHERE s.organization_id = ${this.organizationId} ${like ? sql`AND (s.name ILIKE ${like} OR s.code ILIKE ${like} OR s.phone ILIKE ${like})` : sql``}
        ORDER BY s.name`),
    );
    return rows.map(camel);
  }

  async find(id: string) {
    const [s] = await this.db.select().from(tables.suppliers).where(and(eq(tables.suppliers.id, id), eq(tables.suppliers.organizationId, this.organizationId)));
    return s ?? null;
  }

  async insert(values: SupplierValues) {
    const [row] = await this.db.insert(tables.suppliers).values({ ...values, organizationId: this.organizationId }).returning();
    return row!;
  }

  async update(id: string, values: Partial<SupplierValues>) {
    const [row] = await this.db.update(tables.suppliers).set(values).where(and(eq(tables.suppliers.id, id), eq(tables.suppliers.organizationId, this.organizationId))).returning();
    return row!;
  }
}
