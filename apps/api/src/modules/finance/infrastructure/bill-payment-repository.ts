import { and, eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

/** Payments of supplier bills and expenses, and the cash/bank accounts they are paid from. */
export class BillPaymentRepository extends TenantRepository {
  async cashAccount(id: string) {
    const [a] = await this.db.select().from(tables.cashAccounts).where(and(eq(tables.cashAccounts.id, id), eq(tables.cashAccounts.organizationId, this.organizationId)));
    return a ?? null;
  }

  async insert(values: Omit<typeof tables.billPayments.$inferInsert, 'organizationId'>) {
    const [p] = await this.db.insert(tables.billPayments).values({ ...values, organizationId: this.organizationId }).returning();
    return p!;
  }

  async setEntry(id: string, journalEntryId: string | null) {
    await this.db.update(tables.billPayments).set({ journalEntryId }).where(and(eq(tables.billPayments.id, id), eq(tables.billPayments.organizationId, this.organizationId)));
  }
}
