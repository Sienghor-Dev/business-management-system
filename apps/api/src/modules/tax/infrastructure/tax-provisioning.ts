import { and, eq } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';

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
}

/** Last day of the old NSSF contributory wage band; the new band applies from the next day. */
export const NSSF_BAND_CHANGE = { oldBandEnd: '2026-10-31', newBandFrom: '2026-11-01' } as const;

/**
 * NSSF contribution schemes as effective-dated versions (audit F-05, F-11). The contributory wage
 * band applies to all three schemes: KHR 400,000–1,200,000 until 31 Oct 2026, then
 * KHR 600,000–1,500,000 (Prakas 234/26, per secondary sources — confirm against the NSSF text).
 * The scheduled pension rate change from Oct 2027 is NOT seeded: enter it in Tax → Contributions
 * once the rate is confirmed.
 */
export function nssfSchemes(organizationId: string) {
  const OLD = { wageFloor: '400000', wageCeiling: '1200000', effectiveTo: NSSF_BAND_CHANGE.oldBandEnd };
  const NEW = { wageFloor: '600000', wageCeiling: '1500000', effectiveFrom: NSSF_BAND_CHANGE.newBandFrom };
  const band = 'Contributory wage band KHR 400,000–1,200,000 to Oct 2026; KHR 600,000–1,500,000 from Nov 2026 (Prakas 234/26) — verify with NSSF';
  const base = { organizationId, currency: 'KHR', appliesTo: 'all' as const };
  const pension = { ...base, code: 'NSSF-PENSION', name: 'NSSF pension', employeeRate: '2', employerRate: '2', legalReference: `Sub-decree No. 32 on pension scheme; ${band}` };
  const risk = { ...base, code: 'NSSF-OR', name: 'NSSF occupational risk', employeeRate: '0', employerRate: '0.8', legalReference: `NSSF occupational risk scheme; ${band}` };
  const health = { ...base, code: 'NSSF-HC', name: 'NSSF health care', employeeRate: '0', employerRate: '2.6', legalReference: `NSSF health care scheme; ${band}` };
  return [
    { ...pension, ...OLD, effectiveFrom: '2022-10-01' },
    { ...pension, ...NEW, notes: 'Pension contribution rate is scheduled to change from Oct 2027 — add a new version once confirmed.' },
    { ...risk, ...OLD, effectiveFrom: '2008-01-01', notes: 'Band before 2018 not modelled; payroll before 2018 is out of scope.' },
    { ...risk, ...NEW },
    { ...health, ...OLD, effectiveFrom: '2016-01-01' },
    { ...health, ...NEW },
  ];
}

export async function taxCodeIdByCode(tx: DbExecutor, organizationId: string, code: string) {
  const [row] = await tx.select({ id: tables.taxCodes.id }).from(tables.taxCodes).where(and(eq(tables.taxCodes.organizationId, organizationId), eq(tables.taxCodes.code, code)));
  return row?.id ?? null;
}
