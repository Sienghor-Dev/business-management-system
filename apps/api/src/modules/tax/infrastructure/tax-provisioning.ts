import { and, eq } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import type { SourceReference } from '@bms/database/schema';

const LAW = 'Law on Taxation (2023), Royal Kram NS/RKM/0523/007';

/** Seed versioned Cambodia tax configuration for an organization (idempotent). */
export async function seedCambodiaTax(tx: DbExecutor, organizationId: string, accounts: Map<string, string>) {
  const [existing] = await tx.select({ id: tables.taxCodes.id }).from(tables.taxCodes).where(eq(tables.taxCodes.organizationId, organizationId)).limit(1);
  if (existing) return;
  const outputId = accounts.get('2210')!;
  const inputId = accounts.get('1410')!;
  const codes = [
    { code: 'VAT10', name: 'VAT 10% (standard)', treatment: 'standard', rate: '10', ref: `${LAW} — standard VAT rate` },
    { code: 'VAT0', name: 'VAT 0% (zero-rated)', treatment: 'zero_rated', rate: '0', ref: `${LAW} — zero-rated supplies incl. exports` },
    { code: 'EXEMPT', name: 'VAT exempt', treatment: 'exempt', rate: '0', ref: `${LAW} — exempt supplies` },
    { code: 'OOS', name: 'Out of scope', treatment: 'out_of_scope', rate: '0', ref: 'Not a taxable supply' },
    { code: 'NONE', name: 'No VAT (not VAT-registered)', treatment: 'out_of_scope', rate: '0', ref: 'Business not registered for VAT' },
  ] as const;
  const ids = new Map<string, string>();
  for (const c of codes) {
    const [row] = await tx
      .insert(tables.taxCodes)
      .values({ organizationId, code: c.code, name: c.name, taxType: 'vat', treatment: c.treatment, outputAccountId: outputId, inputAccountId: inputId })
      .returning({ id: tables.taxCodes.id });
    ids.set(c.code, row!.id);
    await tx.insert(tables.taxRates).values({ taxCodeId: row!.id, organizationId, rate: c.rate, effectiveFrom: '2000-01-01', legalReference: c.ref, notes: 'Seeded starting configuration — verify with the GDT.' });
  }
  await tx
    .insert(tables.taxProfiles)
    .values({ organizationId, vatRegistered: false, pricesIncludeTax: false, defaultSalesTaxCodeId: ids.get('NONE')!, defaultPurchaseTaxCodeId: ids.get('NONE')! })
    .onConflictDoNothing();

  const whtAccount = accounts.get('2220')!;
  const wht = [
    { code: 'WHT-SVC-RES', name: 'Services by resident individual', residency: 'resident', rate: '15' },
    { code: 'WHT-RENT', name: 'Rent of movable/immovable property (resident)', residency: 'resident', rate: '10' },
    { code: 'WHT-INT-RES', name: 'Interest paid to resident (non-bank)', residency: 'resident', rate: '15' },
    { code: 'WHT-NONRES', name: 'Payments to non-residents (services, interest, royalties, dividends)', residency: 'non_resident', rate: '14' },
  ] as const;
  for (const w of wht) {
    await tx.insert(tables.withholdingTaxRules).values({
      organizationId, code: w.code, name: w.name, payeeResidency: w.residency, rate: w.rate, effectiveFrom: '2000-01-01',
      legalReference: `${LAW} — withholding tax; verify with the GDT`, payableAccountId: whtAccount,
    });
  }

  const [resident] = await tx
    .insert(tables.salaryTaxSchemes)
    .values({
      organizationId, code: 'SAL-RES', name: 'Tax on salary — resident (progressive)', schemeType: 'resident_salary', method: 'progressive',
      dependentAllowance: '150000', currency: 'KHR', effectiveFrom: '2021-01-01',
      legalReference: `${LAW}; Prakas on tax on salary; MEF salary tax dataset`, notes: 'Monthly brackets in KHR. Dependent allowance per qualifying dependent — verify current amount.',
    })
    .returning({ id: tables.salaryTaxSchemes.id });
  const brackets = [
    ['0', '1500000', '0'],
    ['1500001', '2000000', '5'],
    ['2000001', '8500000', '10'],
    ['8500001', '12500000', '15'],
    ['12500001', null, '20'],
  ] as const;
  await tx.insert(tables.salaryTaxBrackets).values(brackets.map(([lo, hi, rate], i) => ({ schemeId: resident!.id, lowerBound: lo, upperBound: hi, rate, sortOrder: i })));
  await tx.insert(tables.salaryTaxSchemes).values([
    { organizationId, code: 'SAL-NONRES', name: 'Tax on salary — non-resident (flat)', schemeType: 'non_resident_salary', method: 'flat', flatRate: '20', currency: 'KHR', effectiveFrom: '2021-01-01', legalReference: `${LAW} — non-resident salary 20%` },
    { organizationId, code: 'FBT', name: 'Fringe benefit tax', schemeType: 'fringe_benefit', method: 'flat', flatRate: '20', currency: 'KHR', effectiveFrom: '2021-01-01', legalReference: `${LAW} — fringe benefits 20% on market value` },
  ]);
  await tx.insert(tables.contributionSchemes).values(nssfSchemes(organizationId));
  await seedIncomeTaxRules(tx, organizationId);
}

/** Last day of the old NSSF contributory wage band; the new band applies from the next day. */
export const NSSF_BAND_CHANGE = { oldBandEnd: '2026-10-31', newBandFrom: '2026-11-01' } as const;
/** Second phase of the pension scheme (Sub-Decree No. 32): 8% total from the October 2027 contribution period. */
export const NSSF_PENSION_PHASE_2 = { previousEnd: '2027-09-30', from: '2027-10-01', employeeRate: '4', employerRate: '4' } as const;


/** Legal sources behind the seeded NSSF values (Phase 8). Secondary sources are marked as such. */
export const NSSF_SOURCES = {
  band2026: [
    { title: 'Inter-Ministerial Prakas on contributory wage thresholds for the NSSF schemes (MLVT/MEF)', reference: 'No. 234/26', issuedOn: '2026-10-19', kind: 'primary', language: 'km' },
    { title: 'NSSF Notification on implementation of the new contributory wage thresholds from the November 2026 contribution period', reference: 'No. 3135/26', kind: 'primary', language: 'km' },
  ],
  bandBefore2026: [{ title: 'Contributory wage band KHR 400,000–1,200,000 (prior NSSF instruments)', kind: 'secondary', language: 'en' }],
  pension: [{ title: 'Sub-Decree on the Pension Scheme for Persons Defined by the Provisions of the Labour Law', reference: 'Sub-Decree No. 32', kind: 'primary', language: 'en', url: 'https://www.nssf.gov.kh/wp-content/uploads/2023/02/9.-Sub_Decree_No_32_on_Pension_Scheme_for_Persons_Defined_by_the_Provisions_of-_the_Labour_Law-1.pdf' }],
  orHc: [{ title: 'Prakas on contribution rates for occupational risk (0.8%) and health care (2.6%) — assumed-wage contribution table', reference: 'Prakas No. 449', kind: 'primary', language: 'km', url: 'https://www.nssf.gov.kh/wp-content/uploads/2023/02/10.-prkas-449.pdf' }],
} satisfies Record<string, SourceReference[]>;

const PENDING_NSSF = 'Pending Cambodian adviser verification against the Khmer legal instruments and annexes (wage thresholds, calculation method and wage table).';

/**
 * NSSF contribution schemes as effective-dated versions (audit F-05, F-11; Phase 8). The contributory
 * wage band applies to all three schemes: KHR 400,000–1,200,000 until 31 Oct 2026, then
 * KHR 600,000–1,500,000 (Prakas 234/26, Notification 3135/26). Pension is 2% + 2% until Sep 2027 and
 * 4% + 4% from the October 2027 contribution period (Sub-Decree No. 32, second phase). Every row is
 * pending adviser verification; payroll picks the version in force for the contribution period.
 */
export function nssfSchemes(organizationId: string) {
  const OLD = { wageFloor: '400000', wageCeiling: '1200000', effectiveTo: NSSF_BAND_CHANGE.oldBandEnd, sourceReferences: NSSF_SOURCES.bandBefore2026 };
  const NEW = { wageFloor: '600000', wageCeiling: '1500000', effectiveFrom: NSSF_BAND_CHANGE.newBandFrom, sourceReferences: NSSF_SOURCES.band2026 };
  const band = 'Contributory wage band KHR 400,000–1,200,000 to Oct 2026; KHR 600,000–1,500,000 from Nov 2026 (Prakas 234/26, NSSF Notification 3135/26)';
  const base = { organizationId, currency: 'KHR', appliesTo: 'all' as const, calculationMethod: 'capped_actual_wage' as const, verificationStatus: 'pending_adviser_verification' as const };
  const pension = { ...base, code: 'NSSF-PENSION', name: 'NSSF pension', employeeRate: '2', employerRate: '2', legalReference: `Sub-Decree No. 32 on the pension scheme; ${band}` };
  const risk = { ...base, code: 'NSSF-OR', name: 'NSSF occupational risk', employeeRate: '0', employerRate: '0.8', legalReference: `NSSF occupational risk scheme (Prakas 449); ${band}` };
  const health = { ...base, code: 'NSSF-HC', name: 'NSSF health care', employeeRate: '0', employerRate: '2.6', legalReference: `NSSF health care scheme (Prakas 449); ${band}` };
  const withSources = <T extends { sourceReferences: SourceReference[] }>(row: T, extra: SourceReference[]) => ({ ...row, sourceReferences: [...extra, ...row.sourceReferences], notes: PENDING_NSSF });
  return [
    withSources({ ...pension, ...OLD, effectiveFrom: '2022-10-01' }, NSSF_SOURCES.pension),
    withSources({ ...pension, ...NEW, effectiveTo: NSSF_PENSION_PHASE_2.previousEnd }, NSSF_SOURCES.pension),
    withSources(
      { ...pension, ...NEW, effectiveFrom: NSSF_PENSION_PHASE_2.from, employeeRate: NSSF_PENSION_PHASE_2.employeeRate, employerRate: NSSF_PENSION_PHASE_2.employerRate, legalReference: `Sub-Decree No. 32 — second phase: 8% (4% employer + 4% employee) from Oct 2027; ${band}` },
      NSSF_SOURCES.pension,
    ),
    withSources({ ...risk, ...OLD, effectiveFrom: '2008-01-01' }, NSSF_SOURCES.orHc),
    withSources({ ...risk, ...NEW }, NSSF_SOURCES.orHc),
    withSources({ ...health, ...OLD, effectiveFrom: '2016-01-01' }, NSSF_SOURCES.orHc),
    withSources({ ...health, ...NEW }, NSSF_SOURCES.orHc),
  ];
}

const LOT_2023: SourceReference = { title: 'Law on Taxation', reference: 'Royal Kram NS/RKM/0523/007 (2023)', issuedOn: '2023-05-01', kind: 'primary', language: 'km' };

/**
 * Income-tax rules (Phase 8, F-13), seeded as configuration data — never read as constants by the
 * calculation. Seeding a rule does NOT enable prepayment for the business: that is an explicit
 * per-business setting (tax profile), because liability depends on regime, class and exemptions.
 */
export function incomeTaxRules(organizationId: string) {
  return [
    {
      organizationId, kind: 'prepayment' as const, name: 'Monthly prepayment of tax on income', rate: '1', basis: 'turnover_incl_taxes_excl_vat' as const,
      paymentDueDay: 20, applicableClasses: ['small', 'medium', 'large'] as ('small' | 'medium' | 'large')[], applicableRegimes: ['self_assessment'] as 'self_assessment'[],
      creditCarryForwardYears: null, creditableAgainstMinimumTax: true, effectiveFrom: '2000-01-01',
      legalReference: `${LAW}, Article 28 — prepayment of tax on income: 1% of the previous month's turnover inclusive of all taxes except VAT; credited against annual tax on income; due by the 20th of the following month`,
      sourceReferences: [{ ...LOT_2023, title: 'Law on Taxation — Article 28 (prepayment of tax on income)' }],
      verificationStatus: 'pending_adviser_verification' as const,
      notes: 'Starting configuration. Pending adviser verification: applicable taxpayer classes and regimes, rounding, filing deadline rules, carry-forward limit of unused credits (none configured), and whether credits may be set against the minimum tax.',
    },
    {
      organizationId, kind: 'minimum_tax' as const, name: 'Annual minimum tax', rate: '1', basis: 'turnover_incl_taxes_excl_vat' as const,
      paymentDueDay: null, applicableClasses: ['small', 'medium', 'large'] as ('small' | 'medium' | 'large')[], applicableRegimes: ['self_assessment'] as 'self_assessment'[],
      creditCarryForwardYears: null, creditableAgainstMinimumTax: true, effectiveFrom: '2000-01-01',
      legalReference: `${LAW} — annual minimum tax on turnover inclusive of all taxes except VAT; applies only to taxpayers the adviser confirms are subject to it`,
      sourceReferences: [{ ...LOT_2023, title: 'Law on Taxation — minimum tax' }],
      verificationStatus: 'pending_adviser_verification' as const,
      notes: 'Dormant unless the tax profile marks the business as subject to minimum tax. Pending adviser verification of the rate, the article and who is subject to it.',
    },
  ];
}

/** Seed income-tax rules for a business that has none (idempotent; used by new businesses and the 0006 migration test). */
export async function seedIncomeTaxRules(tx: DbExecutor, organizationId: string) {
  const [existing] = await tx.select({ id: tables.incomeTaxRules.id }).from(tables.incomeTaxRules).where(eq(tables.incomeTaxRules.organizationId, organizationId)).limit(1);
  if (existing) return;
  await tx.insert(tables.incomeTaxRules).values(incomeTaxRules(organizationId));
}

export async function taxCodeIdByCode(tx: DbExecutor, organizationId: string, code: string) {
  const [row] = await tx.select({ id: tables.taxCodes.id }).from(tables.taxCodes).where(and(eq(tables.taxCodes.organizationId, organizationId), eq(tables.taxCodes.code, code)));
  return row?.id ?? null;
}
