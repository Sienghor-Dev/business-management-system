import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { createdAt, money, percent, pk, tstz, updatedAt } from './_helpers';
import { user } from './identity';
import { organizations } from './tenancy';
import { accounts, journalEntries } from './finance';

export type TaxTreatment = 'standard' | 'zero_rated' | 'exempt' | 'out_of_scope';

/**
 * Whether a statutory value has been checked against the primary legal text by a qualified
 * Cambodian adviser. Seeded values start as pending; nothing claims compliance until verified.
 */
export type VerificationStatus = 'pending_adviser_verification' | 'verified';

/** A legal source behind a configured value (primary = the instrument itself; secondary = commentary). */
export interface SourceReference {
  title: string;
  reference?: string | null;
  issuedOn?: string | null;
  kind: 'primary' | 'secondary';
  language?: 'km' | 'en' | null;
  url?: string | null;
}

export type IncomeTaxRegime = 'self_assessment' | 'exempt_entity';
export type TaxpayerClass = 'small' | 'medium' | 'large' | 'unregistered';

/** Business tax profile: not every Cambodian business has identical obligations. */
export const taxProfiles = pgTable('tax_profiles', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  countryCode: text().notNull().default('KH'),
  taxpayerClass: text().$type<TaxpayerClass>().notNull().default('small'),
  /** Income tax regime; exempt entities never owe a prepayment of tax on income. */
  incomeTaxRegime: text().$type<IncomeTaxRegime>().notNull().default('self_assessment'),
  /** Monthly prepayment of tax on income is opt-in per business (Phase 8, F-13) — never enabled automatically. */
  prepaymentEnabled: boolean().notNull().default(false),
  prepaymentEnabledFrom: date(),
  /** Qualified Investment Project (QIP). Tax-holiday periods are rows in income_tax_exemptions. */
  qualifiedInvestmentProject: boolean().notNull().default(false),
  qipReference: text(),
  /** Whether the annual minimum tax applies to this business (adviser decision; off by default). */
  subjectToMinimumTax: boolean().notNull().default(false),
  vatRegistered: boolean().notNull().default(false),
  vatNumber: text(),
  pricesIncludeTax: boolean().notNull().default(false),
  defaultSalesTaxCodeId: uuid().references((): AnyPgColumn => taxCodes.id),
  defaultPurchaseTaxCodeId: uuid().references((): AnyPgColumn => taxCodes.id),
  registrationDate: date(),
  notes: text(),
  updatedAt: updatedAt(),
});

export const taxCodes = pgTable(
  'tax_codes',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    taxType: text().$type<'vat' | 'specific' | 'other'>().notNull().default('vat'),
    treatment: text().$type<TaxTreatment>().notNull(),
    appliesTo: text().$type<'sales' | 'purchases' | 'both'>().notNull().default('both'),
    /** Liability account for output tax (sales). */
    outputAccountId: uuid().references(() => accounts.id),
    /** Recoverable asset account for input tax (purchases). */
    inputAccountId: uuid().references(() => accounts.id),
    /** When false, input tax is not recoverable and is capitalized into cost/expense. */
    inputRecoverable: boolean().notNull().default(true),
    description: text(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code)],
);

/** Effective-dated rate history for a tax code. */
export const taxRates = pgTable(
  'tax_rates',
  {
    id: pk(),
    taxCodeId: uuid()
      .notNull()
      .references(() => taxCodes.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    rate: percent().notNull(),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    legalReference: text(),
    notes: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.taxCodeId, t.effectiveFrom),
    check('tax_rate_range', sql`${t.rate} >= 0 AND ${t.rate} <= 100`),
  ],
);

export const withholdingTaxRules = pgTable(
  'withholding_tax_rules',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    description: text(),
    payeeResidency: text().$type<'resident' | 'non_resident' | 'any'>().notNull().default('any'),
    rate: percent().notNull(),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    legalReference: text(),
    payableAccountId: uuid().references(() => accounts.id),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code, t.effectiveFrom)],
);

/** Versioned salary tax schemes (resident progressive, non-resident flat, fringe benefit tax). */
export const salaryTaxSchemes = pgTable(
  'salary_tax_schemes',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    schemeType: text().$type<'resident_salary' | 'non_resident_salary' | 'fringe_benefit'>().notNull(),
    method: text().$type<'progressive' | 'flat'>().notNull(),
    flatRate: percent(),
    /** Monthly reduction of the taxable base per qualifying dependent (resident only). */
    dependentAllowance: money().notNull().default('0'),
    currency: text().notNull().default('KHR'),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    legalReference: text(),
    notes: text(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code, t.effectiveFrom)],
);

export const salaryTaxBrackets = pgTable(
  'salary_tax_brackets',
  {
    id: pk(),
    schemeId: uuid()
      .notNull()
      .references(() => salaryTaxSchemes.id, { onDelete: 'cascade' }),
    /** Inclusive lower bound of monthly taxable salary. */
    lowerBound: money().notNull(),
    /** Inclusive upper bound; NULL = no upper limit. */
    upperBound: money(),
    rate: percent().notNull(),
    sortOrder: integer().notNull(),
  },
  (t) => [index().on(t.schemeId)],
);

/** Social security (e.g. NSSF) contribution schemes with wage floor/ceiling. */
export const contributionSchemes = pgTable(
  'contribution_schemes',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    employeeRate: percent().notNull().default('0'),
    employerRate: percent().notNull().default('0'),
    wageFloor: money(),
    wageCeiling: money(),
    currency: text().notNull().default('KHR'),
    /** Whether the employee share reduces the salary tax base. */
    reducesTaxableSalary: boolean().notNull().default(false),
    appliesTo: text().$type<'all' | 'resident' | 'khmer_nationals'>().notNull().default('all'),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    legalReference: text(),
    notes: text(),
    active: boolean().notNull().default(true),
    /**
     * How the contribution base is derived. Only 'capped_actual_wage' (actual wage clamped to
     * [wageFloor, wageCeiling]) is implemented; NSSF Prakas 449 historically used an assumed-wage
     * table — pending adviser verification whether Prakas 234/26 keeps it (Phase 8, F-05/F-11).
     */
    calculationMethod: text().$type<'capped_actual_wage'>().notNull().default('capped_actual_wage'),
    verificationStatus: text().$type<VerificationStatus>().notNull().default('pending_adviser_verification'),
    sourceReferences: jsonb().$type<SourceReference[]>().notNull().default([]),
    verifiedBy: text().references(() => user.id),
    verifiedAt: tstz(),
    verificationNote: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code, t.effectiveFrom)],
);

/**
 * Versioned income-tax rules (Phase 8, F-13): the monthly prepayment of tax on income and the annual
 * minimum tax are separate kinds. Rates live here, never in application code.
 */
export const incomeTaxRules = pgTable(
  'income_tax_rules',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text().$type<'prepayment' | 'minimum_tax'>().notNull(),
    name: text().notNull(),
    rate: percent().notNull(),
    /** Documented basis; the calculation supports this one basis: turnover incl. taxes other than VAT. */
    basis: text().$type<'turnover_incl_taxes_excl_vat'>().notNull().default('turnover_incl_taxes_excl_vat'),
    /** Prepayment: payable by this day of the month after the period. */
    paymentDueDay: integer(),
    applicableClasses: jsonb().$type<TaxpayerClass[]>().notNull().default(['small', 'medium', 'large']),
    applicableRegimes: jsonb().$type<IncomeTaxRegime[]>().notNull().default(['self_assessment']),
    /** Years an unused prepayment credit may be carried forward; NULL = no limit configured. */
    creditCarryForwardYears: integer(),
    /** Whether prepayment credits may also be set against the minimum tax. */
    creditableAgainstMinimumTax: boolean().notNull().default(true),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    legalReference: text(),
    sourceReferences: jsonb().$type<SourceReference[]>().notNull().default([]),
    verificationStatus: text().$type<VerificationStatus>().notNull().default('pending_adviser_verification'),
    notes: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.kind, t.effectiveFrom),
    check('income_tax_rule_rate', sql`${t.rate} >= 0 AND ${t.rate} <= 100`),
    check('income_tax_rule_due_day', sql`${t.paymentDueDay} IS NULL OR (${t.paymentDueDay} BETWEEN 1 AND 28)`),
    check('income_tax_rule_dates', sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`),
  ],
);

/** QIP tax holidays and statutory exemptions, effective-dated (inclusive). */
export const incomeTaxExemptions = pgTable(
  'income_tax_exemptions',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    kind: text().$type<'qip_tax_holiday' | 'statutory_exemption'>().notNull(),
    description: text().notNull(),
    reference: text(),
    effectiveFrom: date().notNull(),
    effectiveTo: date(),
    exemptsPrepayment: boolean().notNull().default(true),
    exemptsMinimumTax: boolean().notNull().default(true),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId), check('income_tax_exemption_dates', sql`${t.effectiveTo} IS NULL OR ${t.effectiveTo} >= ${t.effectiveFrom}`)],
);

/** One monthly prepayment of tax on income per business and month. */
export const incomeTaxPrepayments = pgTable(
  'income_tax_prepayments',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** First day of the tax month. */
    periodMonth: date().notNull(),
    ruleId: uuid().references(() => incomeTaxRules.id),
    rate: percent().notNull(),
    /** Turnover of the month on non-exempt days: net sales after discounts and refunds + non-VAT taxes + manual revenue. */
    turnoverBase: money().notNull(),
    salesNet: money().notNull().default('0'),
    otherTaxes: money().notNull().default('0'),
    otherRevenue: money().notNull().default('0'),
    exemptDays: integer().notNull().default(0),
    amount: money().notNull(),
    dueDate: date().notNull(),
    status: text().$type<'calculated' | 'exempt' | 'recorded' | 'paid'>().notNull(),
    recordEntryId: uuid().references(() => journalEntries.id),
    paymentEntryId: uuid().references(() => journalEntries.id),
    paymentDate: date(),
    paymentReference: text(),
    calculatedBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.periodMonth),
    check('income_tax_prepayment_amount', sql`${t.amount} >= 0`),
  ],
);

/** Annual tax on income settlement: credits prepayments, applies minimum tax and carries unused credit forward. */
export const incomeTaxSettlements = pgTable(
  'income_tax_settlements',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    taxYear: integer().notNull(),
    turnover: money().notNull(),
    /** Annual tax on income per the return prepared with the adviser (entered, not derived). */
    taxOnIncome: money().notNull(),
    minimumTaxRate: percent(),
    minimumTax: money().notNull(),
    taxDue: money().notNull(),
    prepaymentsPaid: money().notNull(),
    creditBroughtForward: money().notNull(),
    creditExpired: money().notNull(),
    creditApplied: money().notNull(),
    balancePayable: money().notNull(),
    creditCarriedForward: money().notNull(),
    /** Remaining credit after this settlement, by year of origin (FIFO). */
    creditLots: jsonb().$type<{ originYear: number; amount: string }[]>().notNull(),
    postingDate: date().notNull(),
    journalEntryId: uuid().references(() => journalEntries.id),
    notes: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.taxYear)],
);
