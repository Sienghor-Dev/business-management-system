import { and, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { likePattern, TenantRepository } from '../../../shared/repository';

export type CustomerValues = Omit<typeof tables.customers.$inferInsert, 'organizationId' | 'id'>;

/** Customers, their credit sales and the payments received against them. */
export class CustomerRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async listWithBalances(search?: string) {
    const like = search ? likePattern(search) : null;
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT c.id, c.code, c.name, c.phone, c.email, c.tax_id AS "taxId", c.address, c.credit_limit::text AS "creditLimit", c.payment_terms_days AS "paymentTermsDays", c.active,
               coalesce((SELECT sum(balance_due) FROM sales s WHERE s.organization_id = c.organization_id AND s.customer_id = c.id AND s.status = 'completed'), 0)::text AS "balanceDue"
        FROM customers c WHERE c.organization_id = ${this.org} ${like ? sql`AND (c.name ILIKE ${like} OR c.phone ILIKE ${like} OR c.code ILIKE ${like})` : sql``}
        ORDER BY c.name`),
    );
  }

  async find(id: string) {
    const [c] = await this.db.select().from(tables.customers).where(and(eq(tables.customers.id, id), eq(tables.customers.organizationId, this.org)));
    return c ?? null;
  }

  async insert(values: CustomerValues) {
    const [row] = await this.db.insert(tables.customers).values({ ...values, organizationId: this.org }).returning();
    return row!;
  }

  async update(id: string, values: Partial<CustomerValues>) {
    const [row] = await this.db.update(tables.customers).set(values).where(and(eq(tables.customers.id, id), eq(tables.customers.organizationId, this.org))).returning();
    return row!;
  }

  async recentSales(customerId: string) {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`SELECT id, sale_no AS "saleNo", business_date AS date, total::text, balance_due::text AS "balanceDue", status FROM sales WHERE customer_id = ${customerId} AND organization_id = ${this.org} ORDER BY business_date DESC LIMIT 200`),
    );
  }

  payments(customerId: string) {
    return this.db.select().from(tables.customerPayments).where(and(eq(tables.customerPayments.customerId, customerId), eq(tables.customerPayments.organizationId, this.org)));
  }

  async lockSale(id: string) {
    const [s] = await this.db.select().from(tables.sales).where(and(eq(tables.sales.id, id), eq(tables.sales.organizationId, this.org))).for('update');
    return s ?? null;
  }

  async recordPayment(values: Omit<typeof tables.customerPayments.$inferInsert, 'organizationId'>) {
    const [p] = await this.db.insert(tables.customerPayments).values({ ...values, organizationId: this.org }).returning();
    return p!;
  }

  async setPaymentEntry(id: string, journalEntryId: string | null) {
    await this.db.update(tables.customerPayments).set({ journalEntryId }).where(and(eq(tables.customerPayments.id, id), eq(tables.customerPayments.organizationId, this.org)));
  }

  async applyToSale(saleId: string, values: { balanceDue: string; amountPaid: string }) {
    await this.db.update(tables.sales).set(values).where(and(eq(tables.sales.id, saleId), eq(tables.sales.organizationId, this.org)));
  }
}
