import { z } from 'zod';
import { currencyCode, isoDate, moneyString, nonNegativeMoney, optionalText, paginationQuery, positiveMoney, positiveQuantity, rateString, requiredText, uuid, patchSchema } from './common';

export const accountTypes = ['asset', 'liability', 'equity', 'revenue', 'cogs', 'expense', 'other_income', 'other_expense'] as const;

export const accountSchema = z.object({
  code: z.string().trim().regex(/^[0-9A-Za-z.-]{1,20}$/, 'Use up to 20 letters, digits, dots or dashes'),
  name: requiredText(160),
  accountType: z.enum(accountTypes),
  subtype: optionalText(40),
  parentId: uuid.optional().nullable(),
  isPostable: z.boolean().default(true),
  description: optionalText(500),
  active: z.boolean().default(true),
});
export const updateAccountSchema = patchSchema(accountSchema);
export const mappingUpdateSchema = z.object({ mappings: z.record(z.string(), uuid) });

export const journalLineInput = z.object({
  accountId: uuid,
  debit: nonNegativeMoney.default('0'),
  credit: nonNegativeMoney.default('0'),
  description: optionalText(300),
  partyType: z.enum(['customer', 'supplier', 'employee']).optional().nullable(),
  partyId: uuid.optional().nullable(),
});
export const manualJournalSchema = z.object({
  entryDate: isoDate,
  description: requiredText(300),
  entryType: z.enum(['manual', 'adjustment']).default('manual'),
  lines: z.array(journalLineInput).min(2).max(200),
});
export const reverseJournalSchema = z.object({ date: isoDate.optional(), reason: requiredText(300) });

export const journalListQuery = paginationQuery.extend({
  from: isoDate.optional(),
  to: isoDate.optional(),
  sourceType: z.string().max(40).optional(),
  accountId: uuid.optional(),
});
export const ledgerQuery = z.object({ accountId: uuid, from: isoDate.optional(), to: isoDate.optional() });
/** `displayCurrency` (P&L and balance sheet): show the statement translated into the business's other currency. */
export const periodRangeQuery = z.object({ from: isoDate.optional(), to: isoDate.optional(), asOf: isoDate.optional(), format: z.enum(['json', 'csv', 'pdf']).default('json'), displayCurrency: currencyCode.optional() });
/** Aging: FIFO allocation by default; 'explicit' settles the document each payment was recorded against (Phase 8). */
export const agingQuery = periodRangeQuery.extend({ allocation: z.enum(['fifo', 'explicit']).default('fifo') });

// Purchasing
export const supplierSchema = z.object({
  code: optionalText(40),
  name: requiredText(200),
  contactName: optionalText(120),
  phone: optionalText(40),
  email: z.email().optional().nullable().or(z.literal('').transform(() => null)),
  address: optionalText(500),
  taxId: optionalText(40),
  taxResidency: z.enum(['resident', 'non_resident']).default('resident'),
  paymentTermsDays: z.coerce.number().int().min(0).max(365).default(0),
  currency: currencyCode.optional().nullable(),
  notes: optionalText(1000),
  active: z.boolean().default(true),
});
export const purchaseLineInput = z.object({
  productId: uuid,
  description: optionalText(300),
  quantity: positiveQuantity,
  unitCost: nonNegativeMoney,
  discountAmount: nonNegativeMoney.default('0'),
  taxCodeId: uuid.optional().nullable(),
});
export const purchaseSchema = z.object({
  supplierId: uuid,
  locationId: uuid.optional(),
  supplierInvoiceNo: optionalText(80),
  purchaseDate: isoDate,
  dueDate: isoDate.optional().nullable(),
  currency: currencyCode.optional(),
  exchangeRate: rateString.optional(),
  pricesIncludeTax: z.boolean().default(false),
  notes: optionalText(1000),
  lines: z.array(purchaseLineInput).min(1).max(300),
  additionalCosts: z.array(z.object({ description: requiredText(200), amount: positiveMoney })).max(20).default([]),
});
export const postPurchaseSchema = z.object({
  /** Receive everything on posting (default) or only listed quantities. */
  receive: z.enum(['all', 'none', 'partial']).default('all'),
  lines: z.array(z.object({ purchaseLineId: uuid, quantity: positiveQuantity })).optional(),
});
export const receivePurchaseSchema = z.object({ note: optionalText(300), lines: z.array(z.object({ purchaseLineId: uuid, quantity: positiveQuantity })).min(1) });
export const purchaseReturnSchema = z.object({ returnDate: isoDate, reason: requiredText(300), lines: z.array(z.object({ purchaseLineId: uuid, quantity: positiveQuantity })).min(1) });
export const billPaymentSchema = z.object({
  paymentDate: isoDate,
  cashAccountId: uuid,
  amount: positiveMoney,
  exchangeRate: rateString.optional(),
  reference: optionalText(80),
});
export const purchaseListQuery = paginationQuery.extend({
  supplierId: uuid.optional(),
  status: z.enum(['draft', 'posted', 'cancelled', 'all']).default('all'),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

// Expenses
export const expenseCategorySchema = z.object({ name: requiredText(120), accountId: uuid, description: optionalText(300), active: z.boolean().default(true) });
export const expenseSchema = z.object({
  categoryId: uuid,
  supplierId: uuid.optional().nullable(),
  payeeName: optionalText(160),
  expenseDate: isoDate,
  dueDate: isoDate.optional().nullable(),
  description: requiredText(300),
  reference: optionalText(80),
  currency: currencyCode.optional(),
  exchangeRate: rateString.optional(),
  amount: positiveMoney,
  /** Whether `amount` includes VAT. */
  amountIncludesTax: z.boolean().default(false),
  taxCodeId: uuid.optional().nullable(),
  withholdingRuleId: uuid.optional().nullable(),
  submit: z.boolean().default(true),
  /** Pay immediately from this cash/bank account after approval (if the user can approve and pay). */
  payNow: z.object({ cashAccountId: uuid, paymentDate: isoDate.optional() }).optional(),
});
export const expenseDecisionSchema = z.object({ decision: z.enum(['approve', 'reject']), reason: optionalText(300) });
export const recurringExpenseSchema = z.object({
  name: requiredText(120),
  categoryId: uuid,
  supplierId: uuid.optional().nullable(),
  payeeName: optionalText(160),
  amount: positiveMoney,
  currency: currencyCode.optional(),
  taxCodeId: uuid.optional().nullable(),
  frequency: z.enum(['weekly', 'monthly', 'quarterly', 'yearly']),
  startDate: isoDate,
  endDate: isoDate.optional().nullable(),
  dueDays: z.coerce.number().int().min(0).max(120).default(0),
  active: z.boolean().default(true),
});
export const expenseListQuery = paginationQuery.extend({
  status: z.enum(['draft', 'pending_approval', 'approved', 'rejected', 'void', 'all']).default('all'),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  categoryId: uuid.optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

// Cash & bank
export const cashAccountSchema = z.object({
  name: requiredText(120),
  accountKind: z.enum(['cash', 'bank', 'e_wallet']),
  currency: currencyCode,
  bankName: optionalText(120),
  accountNumber: optionalText(60),
  ledgerAccountId: uuid.optional(),
  active: z.boolean().default(true),
});
export const cashTransactionSchema = z.object({
  transactionType: z.enum(['receipt', 'payment', 'transfer', 'deposit', 'withdrawal']),
  cashAccountId: uuid,
  counterCashAccountId: uuid.optional(),
  counterAccountId: uuid.optional(),
  transactionDate: isoDate,
  amount: positiveMoney,
  exchangeRate: rateString.optional(),
  /** For transfers between currencies: amount received in the destination account. */
  counterAmount: positiveMoney.optional(),
  reference: optionalText(80),
  description: requiredText(300),
});
export const reconciliationSchema = z.object({ cashAccountId: uuid, statementDate: isoDate, statementBalance: moneyString });
export const reconcileLinesSchema = z.object({ journalLineIds: z.array(uuid).max(2000), cleared: z.boolean() });

// Cash register
/** Cash per currency in a drawer, e.g. [{ currency: 'USD', amount: '50' }]. */
const drawerAmounts = z.array(z.object({ currency: currencyCode, amount: nonNegativeMoney })).max(5);
/** `openingFloat` is the base-currency float; `floats` adds the float in other currencies (e.g. US dollars). */
export const openSessionSchema = z.object({ cashAccountId: uuid.optional(), locationId: uuid.optional(), openingFloat: nonNegativeMoney, floats: drawerAmounts.optional() });
export const sessionMovementSchema = z.object({ movementType: z.enum(['pay_in', 'pay_out']), amount: positiveMoney, currency: currencyCode.optional(), counterAccountId: uuid.optional(), reason: requiredText(300) });
/** `countedCash` is the base-currency count; `counts` gives the count of each other currency in the drawer. */
export const closeSessionSchema = z.object({ countedCash: nonNegativeMoney, counts: drawerAmounts.optional(), denominations: z.record(z.string(), z.number().int().min(0)).optional(), note: optionalText(500) });
/** Month-end revaluation: closing rates as quoted ("1 USD = 4,100 KHR" → { currency: 'USD', rate: '4100' }); missing ones use the saved rate. */
export const fxRevaluationSchema = z.object({ rates: z.array(z.object({ currency: currencyCode, rate: rateString })).max(5).optional() });
export const approveSessionSchema = z.object({ note: optionalText(500) });

// Customers & receivables
export const customerSchema = z.object({
  code: optionalText(40), name: requiredText(200), phone: optionalText(40), email: z.email().optional().nullable().or(z.literal('').transform(() => null)),
  taxId: optionalText(40), address: optionalText(500), creditLimit: nonNegativeMoney.optional().nullable(), paymentTermsDays: z.coerce.number().int().min(0).max(365).default(0), active: z.boolean().default(true),
  birthday: isoDate.optional().nullable().or(z.literal('').transform(() => null)),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
  notes: optionalText(2000),
});
export const customerPaymentSchema = z.object({ saleId: uuid, paymentDate: isoDate, cashAccountId: uuid, amount: positiveMoney, reference: optionalText(80) });

// Opening balances & periods
export const openingBalanceSchema = z.object({
  asOfDate: isoDate,
  notes: optionalText(500),
  lines: z.array(z.object({ accountId: uuid, debit: nonNegativeMoney.default('0'), credit: nonNegativeMoney.default('0'), partyType: z.enum(['customer', 'supplier']).optional().nullable(), partyId: uuid.optional().nullable(), description: optionalText(300) })).max(1000),
  inventory: z.array(z.object({ productId: uuid, locationId: uuid.optional(), unitCost: nonNegativeMoney })).max(5000).default([]),
});
export const postOpeningBalanceSchema = z.object({ balanceDifferenceToEquity: z.boolean().default(false) });
export const closePeriodSchema = z.object({ acknowledgeWarnings: z.boolean().default(false) });
export const reopenPeriodSchema = z.object({ reason: requiredText(500) });

// Tax
export const taxCodeSchema = z.object({
  code: z.string().trim().regex(/^[A-Z0-9_-]{1,20}$/, 'Use capitals, digits, - or _'),
  name: requiredText(120),
  treatment: z.enum(['standard', 'zero_rated', 'exempt', 'out_of_scope']),
  appliesTo: z.enum(['sales', 'purchases', 'both']).default('both'),
  inputRecoverable: z.boolean().default(true),
  description: optionalText(500),
  active: z.boolean().default(true),
  rate: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/).optional(),
  effectiveFrom: isoDate.optional(),
  legalReference: optionalText(300),
});
export const taxRateSchema = z.object({ rate: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/), effectiveFrom: isoDate, legalReference: optionalText(300), notes: optionalText(500) });
export const taxProfileSchema = z.object({
  taxpayerClass: z.enum(['small', 'medium', 'large', 'unregistered']),
  vatRegistered: z.boolean(),
  vatNumber: optionalText(40),
  pricesIncludeTax: z.boolean(),
  defaultSalesTaxCodeId: uuid.optional().nullable(),
  defaultPurchaseTaxCodeId: uuid.optional().nullable(),
  registrationDate: isoDate.optional().nullable(),
});

// Phase 8 (F-13): prepayment of tax on income, minimum tax and exemptions ---------------------------
const percentRate = z.string().regex(/^\d{1,3}(\.\d{1,6})?$/, { message: 'A percentage such as 1 or 0.5' });
const taxpayerClass = z.enum(['small', 'medium', 'large', 'unregistered']);
const incomeTaxRegime = z.enum(['self_assessment', 'exempt_entity']);
export const sourceReferenceSchema = z.object({
  title: requiredText(300),
  reference: optionalText(200),
  issuedOn: isoDate.optional().nullable(),
  kind: z.enum(['primary', 'secondary']),
  language: z.enum(['km', 'en']).optional().nullable(),
  url: z.url().max(500).optional().nullable(),
});
export const incomeTaxProfileSchema = z
  .object({
    incomeTaxRegime,
    prepaymentEnabled: z.boolean(),
    prepaymentEnabledFrom: isoDate.optional().nullable(),
    qualifiedInvestmentProject: z.boolean(),
    qipReference: optionalText(120),
    subjectToMinimumTax: z.boolean(),
  })
  .refine((v) => !v.prepaymentEnabled || !!v.prepaymentEnabledFrom, { message: 'Choose the month prepayments start', path: ['prepaymentEnabledFrom'] });
export const incomeTaxRuleSchema = z.object({
  kind: z.enum(['prepayment', 'minimum_tax']),
  name: requiredText(120),
  rate: percentRate,
  paymentDueDay: z.number().int().min(1).max(28).optional().nullable(),
  applicableClasses: z.array(taxpayerClass).min(1).optional(),
  applicableRegimes: z.array(incomeTaxRegime).min(1).optional(),
  creditCarryForwardYears: z.number().int().min(0).max(50).optional().nullable(),
  creditableAgainstMinimumTax: z.boolean().optional(),
  effectiveFrom: isoDate,
  legalReference: requiredText(300),
  sourceReferences: z.array(sourceReferenceSchema).max(10).optional(),
  notes: optionalText(1000),
});
export const incomeTaxExemptionSchema = z
  .object({
    kind: z.enum(['qip_tax_holiday', 'statutory_exemption']),
    description: requiredText(300),
    reference: optionalText(200),
    effectiveFrom: isoDate,
    effectiveTo: isoDate.optional().nullable(),
    exemptsPrepayment: z.boolean(),
    exemptsMinimumTax: z.boolean(),
  })
  .refine((v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom, { message: 'The end date is before the start date', path: ['effectiveTo'] });
export const prepaymentCalculateSchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Month must be YYYY-MM' }) });
export const prepaymentPaymentSchema = z.object({ cashAccountId: uuid, paymentDate: isoDate, reference: optionalText(120) });
export const incomeTaxSettlementSchema = z.object({
  taxYear: z.number().int().min(2000).max(2100),
  /** Annual tax on income from the return prepared with the tax adviser. */
  taxOnIncome: nonNegativeMoney,
  postingDate: isoDate.optional(),
  notes: optionalText(1000),
});

// Phase 8 (F-05 / F-11): effective-dated NSSF scheme versions with verification status --------------
export const contributionVersionSchema = z
  .object({
    employeeRate: percentRate,
    employerRate: percentRate,
    wageFloor: nonNegativeMoney.optional().nullable(),
    wageCeiling: nonNegativeMoney.optional().nullable(),
    effectiveFrom: isoDate,
    legalReference: requiredText(300),
    sourceReferences: z.array(sourceReferenceSchema).max(10).optional(),
    notes: optionalText(1000),
  })
  .refine((v) => !v.wageFloor || !v.wageCeiling || Number(v.wageCeiling) >= Number(v.wageFloor), { message: 'The ceiling is below the floor', path: ['wageCeiling'] });
export const contributionVerificationSchema = z.object({ status: z.enum(['verified', 'pending_adviser_verification']), note: requiredText(1000) });

export const financeSettingsSchema = z.object({
  costingMethod: z.enum(['weighted_average']).optional(), cashVarianceApprovalThreshold: nonNegativeMoney.optional(), expenseSelfApprovalLimit: nonNegativeMoney.optional(), fiscalYearStartMonth: z.number().int().min(1).max(12).optional(),
  /** Phase 8: 'sole_approver_only' refuses self-approval while another approver exists. */
  selfApprovalPolicy: z.enum(['allowed', 'sole_approver_only']).optional(),
  /** Phase 8: two different approvers at or above this amount (base currency); null turns it off. */
  expenseSecondApprovalThreshold: positiveMoney.nullable().optional(),
});
export const inventoryRevaluationSchema = z.object({ productId: uuid, locationId: uuid.optional(), unitCost: nonNegativeMoney, reason: requiredText(300) });
