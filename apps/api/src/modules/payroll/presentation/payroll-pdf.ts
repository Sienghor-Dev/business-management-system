import { dec, sum } from '@bms/shared';

const PAYMENT_METHODS: Record<string, string> = { bank_transfer: 'Bank transfer', cash: 'Cash', cheque: 'Cheque', e_wallet: 'E-wallet' };
import type { ServiceScope } from '../../../shared/context';
import { fmtQty, moneyFormatter } from '../../../shared/pdf/pdf-report';
import { fmtDate, periodLabel, startReport } from '../../../shared/pdf/respond';
import type { PayrollRunService } from '../application/payroll-run-service';

type Payslip = Awaited<ReturnType<PayrollRunService['payslip']>>;
interface Snapshot { code: string; name: string; position: string | null; department: string | null; residency: string; dependents: number; nssfNumber: string | null; bankName: string | null; bankAccountNumber: string | null }

/** One employee's payslip. */
export async function payslipPdf(scope: ServiceScope, s: Payslip) {
  const m = moneyFormatter(s.run.currency);
  const e = s.employeeSnapshot as unknown as Snapshot;
  const r = await startReport(scope, `Payslip ${s.payslipNo}`, `${s.run.name} · ${periodLabel(s.run.periodStart, s.run.periodEnd)} · paid ${fmtDate(s.run.paymentDate)} · ${s.run.currency}`, {
    disclaimer: 'Confidential. Salary tax and NSSF calculated with the configuration effective for this period.',
  });
  r.keyValues([
    ['Employee', `${e.name} (${e.code})`],
    ['Position / department', [e.position, e.department].filter(Boolean).join(' · ') || '—'],
    ['Tax residency / dependents', `${e.residency === 'resident' ? 'Resident' : 'Non-resident'} · ${e.dependents}`],
    ['NSSF number', e.nssfNumber ?? '—'],
    ['Paid by', `${PAYMENT_METHODS[s.paymentMethod] ?? s.paymentMethod}${e.bankName || e.bankAccountNumber ? ` · ${[e.bankName, e.bankAccountNumber].filter(Boolean).join(' ')}` : ''}`],
  ]);
  const earnings = s.items.filter((i) => i.itemType === 'earning' && !dec(i.amount).eq(0));
  r.heading('Earnings').table(
    [{ label: 'Item', width: 5 }, { label: 'Amount', width: 1.8, align: 'right' }],
    [
      { cells: [`Base salary (${s.salaryType}${dec(s.absenceDays).gt(0) ? `, ${fmtQty(s.absenceDays)} day(s) absent` : ''})`, m(s.baseSalary)] },
      ...(dec(s.absenceDeduction).gt(0) ? [{ cells: ['Absence deduction', m(dec(s.absenceDeduction).neg().toString())] }] : []),
      ...earnings.map((i) => ({ cells: [i.name, m(i.amount)] })),
      { cells: ['Gross earnings', m(s.grossEarnings)], style: 'subtotal' as const },
    ],
  );
  const deductions = s.items.filter((i) => ['deduction', 'tax', 'employee_contribution', 'loan_repayment'].includes(i.itemType));
  r.heading('Deductions').table(
    [{ label: 'Item', width: 5 }, { label: 'Amount', width: 1.8, align: 'right' }],
    deductions.length ? [...deductions.map((i) => ({ cells: [i.name, m(i.amount)] })), { cells: ['Total deductions', m(sum(deductions.map((i) => i.amount)).toString())], style: 'subtotal' as const }] : [],
    { emptyText: 'No deductions.' },
  );
  const reimbursements = s.items.filter((i) => i.itemType === 'reimbursement');
  if (reimbursements.length) r.heading('Reimbursements (not taxed)').table([{ label: 'Item', width: 5 }, { label: 'Amount', width: 1.8, align: 'right' }], reimbursements.map((i) => ({ cells: [i.name, m(i.amount)] })));
  r.keyValues([
    ['Taxable salary', m(s.taxableSalary)],
    ['Salary tax base (KHR)', moneyFormatter('KHR')(s.taxBaseKhr)],
    ['Net pay', m(s.netPay), 'total'],
  ]);
  const employer = s.items.filter((i) => i.itemType === 'employer_contribution');
  if (employer.length) r.heading('Paid by the employer (not deducted)').table([{ label: 'Item', width: 5 }, { label: 'Amount', width: 1.8, align: 'right' }], employer.map((i) => ({ cells: [i.name, m(i.amount)], style: 'muted' as const })));
  return r;
}

/** Approved and paid payroll runs over a period. */
export async function payrollSummaryPdf(scope: ServiceScope, from: string, to: string, rows: Record<string, unknown>[]) {
  const m = moneyFormatter(scope.tenant.organization.baseCurrency);
  const r = await startReport(scope, 'Payroll Summary', `${periodLabel(from, to)} · approved and paid runs`, { landscape: true });
  r.table(
    [{ label: 'Run', width: 1.2 }, { label: 'Name', width: 2.4 }, { label: 'Period', width: 2.4 }, { label: 'Staff', width: 0.7, align: 'right' }, { label: 'Gross', width: 1.4, align: 'right' }, { label: 'Salary tax', width: 1.3, align: 'right' }, { label: 'NSSF (emp.)', width: 1.3, align: 'right' }, { label: 'NSSF (employer)', width: 1.4, align: 'right' }, { label: 'Net pay', width: 1.4, align: 'right' }],
    rows.map((x) => ({
      cells: [String(x.runNo), String(x.name), periodLabel(String(x.periodStart), String(x.periodEnd)), String(x.employees), m(x.gross as string), m(x.salaryTax as string), m(x.employeeContributions as string), m(x.employerContributions as string), m(x.netPay as string)],
    })),
    { emptyText: 'No approved payroll runs in this period.' },
  );
  return r;
}
