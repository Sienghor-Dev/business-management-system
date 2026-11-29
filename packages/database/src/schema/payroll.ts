import { boolean, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, fxRate, money, pk, quantity, tstz, updatedAt } from './_helpers';
import { user } from './identity';
import { organizationMembers, organizations } from './tenancy';
import { accounts, cashAccounts, journalEntries } from './finance';

export const employees = pgTable(
  'employees',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeCode: text().notNull(),
    firstName: text().notNull(),
    lastName: text().notNull(),
    gender: text().$type<'male' | 'female' | 'other'>(),
    dateOfBirth: date(),
    nationality: text(),
    idNumber: text(),
    phone: text(),
    email: text(),
    position: text(),
    department: text(),
    hireDate: date().notNull(),
    terminationDate: date(),
    employmentStatus: text().$type<'active' | 'on_leave' | 'terminated'>().notNull().default('active'),
    employmentType: text().$type<'full_time' | 'part_time' | 'contract' | 'casual'>().notNull().default('full_time'),
    taxResidency: text().$type<'resident' | 'non_resident'>().notNull().default('resident'),
    /** Qualifying dependents (dependent spouse + minor children) for resident salary tax. */
    dependents: integer().notNull().default(0),
    nssfNumber: text(),
    socialSecurityEnrolled: boolean().notNull().default(true),
    paymentMethod: text().$type<'cash' | 'bank_transfer'>().notNull().default('bank_transfer'),
    bankName: text(),
    bankAccountName: text(),
    bankAccountNumber: text(),
    memberId: uuid().references(() => organizationMembers.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.employeeCode)],
);

/** Effective-dated compensation history. */
export const employeeCompensations = pgTable(
  'employee_compensations',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    salaryType: text().$type<'monthly' | 'daily' | 'hourly'>().notNull(),
    /** Monthly salary, daily wage or hourly wage depending on salaryType. */
    amount: money().notNull(),
    currency: text().notNull(),
    standardDaysPerMonth: integer().notNull().default(26),
    standardHoursPerDay: integer().notNull().default(8),
    effectiveFrom: date().notNull(),
    note: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.employeeId, t.effectiveFrom)],
);

export const payComponents = pgTable(
  'pay_components',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    componentType: text().$type<'earning' | 'deduction' | 'reimbursement'>().notNull(),
    category: text()
      .$type<'allowance' | 'bonus' | 'overtime' | 'commission' | 'fringe_benefit' | 'deduction' | 'reimbursement' | 'other'>()
      .notNull(),
    /** Earnings: part of the salary tax base. */
    taxable: boolean().notNull().default(true),
    /** Fringe benefits are taxed under FBT instead of salary tax. */
    isFringeBenefit: boolean().notNull().default(false),
    /** Expense account (earnings/reimbursements) or liability account (deductions). */
    accountId: uuid().references(() => accounts.id),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code)],
);

export const employeeRecurringComponents = pgTable(
  'employee_recurring_components',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    componentId: uuid()
      .notNull()
      .references(() => payComponents.id),
    amount: money().notNull(),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
  },
  (t) => [index().on(t.employeeId)],
);

/** Salary advances and employee loans, repaid through payroll deductions. */
export const employeeLoans = pgTable(
  'employee_loans',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id),
    loanType: text().$type<'advance' | 'loan'>().notNull(),
    principal: money().notNull(),
    currency: text().notNull(),
    installmentAmount: money().notNull(),
    outstandingBalance: money().notNull(),
    disbursedDate: date().notNull(),
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    status: text().$type<'active' | 'settled' | 'cancelled'>().notNull().default('active'),
    note: text(),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.employeeId)],
);

export const payrollRuns = pgTable(
  'payroll_runs',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    runNo: text().notNull(),
    name: text().notNull(),
    periodStart: date().notNull(),
    periodEnd: date().notNull(),
    paymentDate: date().notNull(),
    currency: text().notNull(),
    /** Rate to convert payroll currency → KHR for salary tax when paying in another currency. */
    taxExchangeRate: fxRate().notNull().default('1'),
    status: text().$type<'draft' | 'calculated' | 'approved' | 'paid' | 'cancelled'>().notNull().default('draft'),
    totalGross: money().notNull().default('0'),
    totalDeductions: money().notNull().default('0'),
    totalTax: money().notNull().default('0'),
    totalNet: money().notNull().default('0'),
    totalEmployerContributions: money().notNull().default('0'),
    /** Employees selected for the run; null = all active employees paid in the run currency. */
    employeeIds: jsonb().$type<string[]>(),
    notes: text(),
    calculatedAt: tstz(),
    approvedBy: text().references(() => user.id),
    approvedAt: tstz(),
    paidAt: tstz(),
    accrualEntryId: uuid().references(() => journalEntries.id),
    paymentEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.runNo),
    index().on(t.organizationId, t.periodStart),
    uniqueIndex('payroll_runs_one_live_per_period')
      .on(t.organizationId, t.periodStart, t.periodEnd)
      .where(sql`${t.status} <> 'cancelled'`),
  ],
);

/** One payslip per employee per run, with an immutable snapshot of inputs once approved. */
export const payslips = pgTable(
  'payslips',
  {
    id: pk(),
    runId: uuid()
      .notNull()
      .references(() => payrollRuns.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id),
    payslipNo: text().notNull(),
    employeeSnapshot: jsonb().$type<Record<string, unknown>>().notNull(),
    salaryType: text().notNull(),
    baseRate: money().notNull(),
    workedUnits: quantity(),
    absenceDays: quantity().notNull().default('0'),
    overtimeHours: quantity().notNull().default('0'),
    baseSalary: money().notNull(),
    absenceDeduction: money().notNull().default('0'),
    grossEarnings: money().notNull(),
    taxableSalary: money().notNull(),
    /** Salary tax base in KHR, after dependent allowance and deductions. */
    taxBaseKhr: money().notNull(),
    salaryTax: money().notNull(),
    fringeBenefits: money().notNull().default('0'),
    fringeBenefitTax: money().notNull().default('0'),
    employeeContributions: money().notNull().default('0'),
    employerContributions: money().notNull().default('0'),
    otherDeductions: money().notNull().default('0'),
    loanRepayments: money().notNull().default('0'),
    reimbursements: money().notNull().default('0'),
    netPay: money().notNull(),
    paymentMethod: text().notNull(),
    calculation: jsonb().$type<Record<string, unknown>>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.runId, t.employeeId), uniqueIndex().on(t.organizationId, t.payslipNo)],
);

export const payslipItems = pgTable(
  'payslip_items',
  {
    id: pk(),
    payslipId: uuid()
      .notNull()
      .references(() => payslips.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    componentId: uuid().references(() => payComponents.id),
    loanId: uuid().references(() => employeeLoans.id),
    code: text().notNull(),
    name: text().notNull(),
    itemType: text()
      .$type<'earning' | 'deduction' | 'reimbursement' | 'tax' | 'employee_contribution' | 'employer_contribution' | 'loan_repayment'>()
      .notNull(),
    taxable: boolean().notNull().default(false),
    amount: money().notNull(),
    meta: jsonb(),
  },
  (t) => [index().on(t.payslipId)],
);

/** Per-run inputs (one-off allowances, bonuses, overtime hours, absences) entered before calculation. */
export const payrollInputs = pgTable(
  'payroll_inputs',
  {
    id: pk(),
    runId: uuid()
      .notNull()
      .references(() => payrollRuns.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    employeeId: uuid()
      .notNull()
      .references(() => employees.id),
    inputType: text().$type<'component' | 'overtime_hours' | 'absence_days' | 'worked_units'>().notNull(),
    componentId: uuid().references(() => payComponents.id),
    amount: money(),
    quantity: quantity(),
    note: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.runId, t.employeeId)],
);
