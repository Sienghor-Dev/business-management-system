import { eq } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';

/** Default pay components (editable). */
export async function seedPayrollDefaults(tx: DbExecutor, organizationId: string, accounts: Map<string, string>) {
  const [existing] = await tx.select({ id: tables.payComponents.id }).from(tables.payComponents).where(eq(tables.payComponents.organizationId, organizationId)).limit(1);
  if (existing) return;
  const salary = accounts.get('6100')!;
  const fringe = accounts.get('6120')!;
  const misc = accounts.get('6800')!;
  const otherIncome = accounts.get('4900')!;
  await tx.insert(tables.payComponents).values([
    { organizationId, code: 'ALW-TRANSPORT', name: 'Transport allowance', componentType: 'earning', category: 'allowance', taxable: true, accountId: salary },
    { organizationId, code: 'ALW-MEAL', name: 'Meal allowance', componentType: 'earning', category: 'allowance', taxable: true, accountId: salary },
    { organizationId, code: 'BONUS', name: 'Bonus', componentType: 'earning', category: 'bonus', taxable: true, accountId: salary },
    { organizationId, code: 'OT', name: 'Overtime', componentType: 'earning', category: 'overtime', taxable: true, accountId: salary },
    { organizationId, code: 'COMMISSION', name: 'Sales commission', componentType: 'earning', category: 'commission', taxable: true, accountId: salary },
    { organizationId, code: 'FB-HOUSING', name: 'Housing (fringe benefit)', componentType: 'earning', category: 'fringe_benefit', taxable: false, isFringeBenefit: true, accountId: fringe },
    { organizationId, code: 'REIMB', name: 'Expense reimbursement', componentType: 'reimbursement', category: 'reimbursement', taxable: false, accountId: misc },
    { organizationId, code: 'DED-OTHER', name: 'Other deduction (recovery)', componentType: 'deduction', category: 'deduction', taxable: false, accountId: otherIncome },
  ]);
}
