import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { createdAt, money, percent, pk, updatedAt } from './_helpers';
import { user } from './identity';
import { organizations } from './tenancy';
import { accounts } from './finance';

export type TaxTreatment = 'standard' | 'zero_rated' | 'exempt' | 'out_of_scope';

/** Business tax profile: not every Cambodian business has identical obligations. */
export const taxProfiles = pgTable('tax_profiles', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  countryCode: text().notNull().default('KH'),
  taxpayerClass: text().$type<'small' | 'medium' | 'large' | 'unregistered'>().notNull().default('small'),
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
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code, t.effectiveFrom)],
);
