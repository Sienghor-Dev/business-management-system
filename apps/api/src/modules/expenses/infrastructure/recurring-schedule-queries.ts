import { and, eq, lte } from 'drizzle-orm';
import { tables, type Database } from '@bms/database';

/**
 * Cross-tenant reads for the recurring-expense cron job (system context, not a tenant request).
 * Every later write goes through ExpenseService with the business's own tenant scope.
 */
export async function recurringTemplatesDue(db: Database, onOrBefore: string) {
  return db
    .selectDistinct({ organizationId: tables.recurringExpenses.organizationId, createdBy: tables.recurringExpenses.createdBy })
    .from(tables.recurringExpenses)
    .where(and(eq(tables.recurringExpenses.active, true), lte(tables.recurringExpenses.nextRunDate, onOrBefore)));
}

export async function organizationForJob(db: Database, organizationId: string) {
  const [org] = await db.select().from(tables.organizations).where(eq(tables.organizations.id, organizationId));
  return org ?? null;
}
