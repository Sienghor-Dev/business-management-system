import { z } from 'zod';
import { currencyCode, isoDate, nonNegativeMoney, nonNegativeQuantity, optionalText, positiveMoney, rateString, requiredText, uuid, patchSchema } from './common';

export const employeeSchema = z.object({
  employeeCode: z.string().trim().min(1).max(30),
  firstName: requiredText(80),
  lastName: requiredText(80),
  gender: z.enum(['male', 'female', 'other']).optional().nullable(),
  dateOfBirth: isoDate.optional().nullable(),
  nationality: optionalText(60),
  idNumber: optionalText(40),
  phone: optionalText(40),
  email: z.email().optional().nullable().or(z.literal('').transform(() => null)),
  position: optionalText(80),
  department: optionalText(80),
  hireDate: isoDate,
  terminationDate: isoDate.optional().nullable(),
  employmentStatus: z.enum(['active', 'on_leave', 'terminated']).default('active'),
  employmentType: z.enum(['full_time', 'part_time', 'contract', 'casual']).default('full_time'),
  taxResidency: z.enum(['resident', 'non_resident']).default('resident'),
  dependents: z.coerce.number().int().min(0).max(20).default(0),
  nssfNumber: optionalText(40),
  socialSecurityEnrolled: z.boolean().default(true),
  paymentMethod: z.enum(['cash', 'bank_transfer']).default('bank_transfer'),
  bankName: optionalText(80),
  bankAccountName: optionalText(120),
  bankAccountNumber: optionalText(40),
  compensation: z.object({ salaryType: z.enum(['monthly', 'daily', 'hourly']), amount: positiveMoney, currency: currencyCode, standardDaysPerMonth: z.coerce.number().int().min(1).max(31).default(26), standardHoursPerDay: z.coerce.number().int().min(1).max(24).default(8), effectiveFrom: isoDate }).optional(),
});
export const updateEmployeeSchema = patchSchema(employeeSchema.omit({ compensation: true }));
export const compensationSchema = z.object({ salaryType: z.enum(['monthly', 'daily', 'hourly']), amount: positiveMoney, currency: currencyCode, standardDaysPerMonth: z.coerce.number().int().min(1).max(31).default(26), standardHoursPerDay: z.coerce.number().int().min(1).max(24).default(8), effectiveFrom: isoDate, note: optionalText(300) });
export const recurringComponentSchema = z.object({ componentId: uuid, amount: positiveMoney, effectiveFrom: isoDate, effectiveTo: isoDate.optional().nullable() });
export const payComponentSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_-]{1,30}$/), name: requiredText(120), componentType: z.enum(['earning', 'deduction', 'reimbursement']),
  category: z.enum(['allowance', 'bonus', 'overtime', 'commission', 'fringe_benefit', 'deduction', 'reimbursement', 'other']),
  taxable: z.boolean().default(true), isFringeBenefit: z.boolean().default(false), accountId: uuid.optional().nullable(), active: z.boolean().default(true),
});
export const employeeLoanSchema = z.object({ employeeId: uuid, loanType: z.enum(['advance', 'loan']), principal: positiveMoney, installmentAmount: positiveMoney, disbursedDate: isoDate, cashAccountId: uuid, note: optionalText(300) });
export const payrollRunSchema = z.object({ name: requiredText(120), periodStart: isoDate, periodEnd: isoDate, paymentDate: isoDate, currency: currencyCode.optional(), taxExchangeRate: rateString.optional(), employeeIds: z.array(uuid).optional(), notes: optionalText(500) });
export const payrollInputsSchema = z.object({
  inputs: z.array(z.object({ employeeId: uuid, inputType: z.enum(['component', 'overtime_hours', 'absence_days', 'worked_units']), componentId: uuid.optional().nullable(), amount: nonNegativeMoney.optional().nullable(), quantity: nonNegativeQuantity.optional().nullable(), note: optionalText(200) })).max(2000),
});
export const payPayrollSchema = z.object({ cashAccountId: uuid, paymentDate: isoDate.optional() });
