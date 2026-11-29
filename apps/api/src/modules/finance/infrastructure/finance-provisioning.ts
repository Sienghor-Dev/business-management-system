import { and, eq } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { toBusinessDate } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { CAMBODIA_COA, DEFAULT_EXPENSE_CATEGORIES, NORMAL_BALANCE } from '../domain/chart-of-accounts';

/**
 * Seeds another module contributes when a business's Finance foundation is created (tax codes,
 * payroll components…). Registered by the composition root (modules/integrations.ts) so Finance
 * does not import the modules that depend on it (audit F-16).
 */
export type FinanceProvisioner = (tx: DbExecutor, organizationId: string, accountIdsByCode: Map<string, string>) => Promise<void>;
const provisioners = new Map<string, FinanceProvisioner>();
export function registerFinanceProvisioner(name: string, fn: FinanceProvisioner) {
  provisioners.set(name, fn);
}

/**
 * Lazily initialize the Finance foundation the first time a business uses it:
 * chart of accounts, posting mappings, cash/bank accounts, expense categories,
 * tax and payroll configuration. Idempotent and safe under concurrency (the
 * finance_settings row is the lock).
 */
export async function ensureFinanceInitialized(tx: DbExecutor, scope: Pick<ServiceScope, 'tenant'>): Promise<void> {
  const orgId = scope.tenant.organizationId;
  await tx.insert(tables.financeSettings).values({ organizationId: orgId }).onConflictDoNothing();
  const [settings] = await tx.select().from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, orgId)).for('update');
  if (settings!.initializedAt) return;

  const today = toBusinessDate(new Date(), scope.tenant.organization.timezone);
  const ids = new Map<string, string>();
  for (const a of CAMBODIA_COA) {
    const [row] = await tx
      .insert(tables.accounts)
      .values({
        organizationId: orgId,
        code: a.code,
        name: a.name,
        accountType: a.type,
        subtype: a.subtype ?? null,
        parentId: a.parent ? ids.get(a.parent)! : null,
        normalBalance: a.normal ?? NORMAL_BALANCE[a.type],
        isPostable: !a.header,
        isSystem: !!a.mapping || !!a.header,
      })
      .onConflictDoNothing()
      .returning({ id: tables.accounts.id });
    if (row) ids.set(a.code, row.id);
    else {
      const [existing] = await tx.select({ id: tables.accounts.id }).from(tables.accounts).where(and(eq(tables.accounts.organizationId, orgId), eq(tables.accounts.code, a.code)));
      ids.set(a.code, existing!.id);
    }
  }
  for (const a of CAMBODIA_COA.filter((x) => x.mapping)) {
    await tx.insert(tables.accountMappings).values({ organizationId: orgId, mappingKey: a.mapping!, accountId: ids.get(a.code)! }).onConflictDoNothing();
  }
  const currency = scope.tenant.organization.baseCurrency;
  await tx
    .insert(tables.cashAccounts)
    .values([
      { organizationId: orgId, name: 'Cash on hand', accountKind: 'cash', currency, ledgerAccountId: ids.get('1110')!, isDefault: true },
      { organizationId: orgId, name: 'Bank account', accountKind: 'bank', currency, ledgerAccountId: ids.get('1120')! },
    ])
    .onConflictDoNothing();
  for (const c of DEFAULT_EXPENSE_CATEGORIES) {
    await tx.insert(tables.expenseCategories).values({ organizationId: orgId, name: c.name, accountId: ids.get(c.account)! }).onConflictDoNothing();
  }
  // Never initialize a partial foundation: the tax and payroll seeds must be wired in.
  if (!provisioners.has('tax') || !provisioners.has('payroll')) throw new Error('Finance provisioners are not registered (call registerModuleIntegrations())');
  for (const fn of provisioners.values()) await fn(tx, orgId, ids);
  await tx.update(tables.financeSettings).set({ initializedAt: new Date(), booksStartDate: settings!.booksStartDate ?? today }).where(eq(tables.financeSettings.organizationId, orgId));
}
