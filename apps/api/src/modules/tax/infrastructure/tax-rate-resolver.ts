import { and, desc, eq, inArray, lte, or, isNull, gte } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import type { SaleTaxResolver } from '../../sales/application/ports';

/** Effective rate per tax code on a date (latest effective_from ≤ date, not ended). */
export async function effectiveRates(tx: DbExecutor, organizationId: string, codeIds: string[], date: string): Promise<Map<string, string>> {
  if (!codeIds.length) return new Map();
  const rows = await tx
    .select({ codeId: tables.taxRates.taxCodeId, rate: tables.taxRates.rate, from: tables.taxRates.effectiveFrom })
    .from(tables.taxRates)
    .where(
      and(
        eq(tables.taxRates.organizationId, organizationId),
        inArray(tables.taxRates.taxCodeId, codeIds),
        lte(tables.taxRates.effectiveFrom, date),
        or(isNull(tables.taxRates.effectiveTo), gte(tables.taxRates.effectiveTo, date)),
      ),
    )
    .orderBy(desc(tables.taxRates.effectiveFrom));
  const out = new Map<string, string>();
  for (const r of rows) if (!out.has(r.codeId)) out.set(r.codeId, r.rate);
  return out;
}

/** VAT for POS sales: only VAT-registered businesses charge VAT; product code overrides the profile default. */
export const saleTaxResolver: SaleTaxResolver = {
  async resolve(tx, scope, products, date) {
    const orgId = scope.tenant.organizationId;
    const [profile] = await tx.select().from(tables.taxProfiles).where(eq(tables.taxProfiles.organizationId, orgId));
    const byProduct = new Map<string, { taxCodeId: string | null; rate: string }>();
    if (!profile || !profile.vatRegistered) return { pricesIncludeTax: false, byProduct };
    const codeFor = (p: { taxCodeId: string | null }) => p.taxCodeId ?? profile.defaultSalesTaxCodeId;
    const rates = await effectiveRates(tx, orgId, [...new Set(products.map(codeFor).filter((x): x is string => !!x))], date);
    for (const p of products) {
      const code = codeFor(p);
      byProduct.set(p.id, { taxCodeId: code, rate: code ? (rates.get(code) ?? '0') : '0' });
    }
    return { pricesIncludeTax: profile.pricesIncludeTax, byProduct };
  },
};
