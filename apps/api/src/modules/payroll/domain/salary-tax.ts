import { add, dec, div, gt, lt, max, min, mul, round, sub, sum, type DecimalInput } from '@bms/shared';

export interface Bracket {
  lowerBound: string;
  upperBound: string | null;
  rate: string;
}

/**
 * Progressive tax applied band by band (each band taxes only the portion of
 * income inside it). Bounds are inclusive integers in KHR as published by the
 * GDT (0–1,500,000; 1,500,001–2,000,000; …).
 */
export function progressiveTax(base: DecimalInput, brackets: Bracket[]): string {
  const income = dec(base);
  if (income.lte(0)) return '0.0000';
  let tax = dec(0);
  const sorted = [...brackets].sort((a, b) => dec(a.lowerBound).cmp(dec(b.lowerBound)));
  for (const [i, b] of sorted.entries()) {
    // Treat the published lower bound "x+1" as the end of the previous band.
    const lower = i === 0 ? dec(b.lowerBound) : dec(sorted[i - 1]!.upperBound ?? b.lowerBound);
    const upper = b.upperBound === null ? income : min(income, b.upperBound);
    if (lt(upper, lower) || upper.eq(lower)) continue;
    tax = tax.plus(mul(sub(upper, lower), div(b.rate, 100)));
    if (b.upperBound !== null && !gt(income, b.upperBound)) break;
  }
  return round(tax, 0).toFixed(4); // salary tax is assessed in whole riel
}

export interface ContributionRule {
  code: string;
  employeeRate: string;
  employerRate: string;
  wageFloor: string | null;
  wageCeiling: string | null;
}

/**
 * The version of each scheme in force on a date, from rows already filtered to that date.
 * Picks the latest `effectiveFrom` per code regardless of input order.
 */
export function latestVersionPerCode<T extends { code: string; effectiveFrom: string }>(rows: T[]): T[] {
  const out = new Map<string, T>();
  for (const r of rows) {
    const cur = out.get(r.code);
    if (!cur || r.effectiveFrom > cur.effectiveFrom) out.set(r.code, r);
  }
  return [...out.values()];
}

/** Social security contributions on an assumed wage clamped to floor/ceiling (KHR). */
export function contributions(grossKhr: DecimalInput, rules: ContributionRule[]) {
  return rules.map((r) => {
    let wage = dec(grossKhr);
    if (r.wageFloor) wage = max(wage, r.wageFloor);
    if (r.wageCeiling) wage = min(wage, r.wageCeiling);
    return {
      code: r.code,
      wageBase: wage.toFixed(4),
      employee: round(mul(wage, div(r.employeeRate, 100)), 0).toFixed(4),
      employer: round(mul(wage, div(r.employerRate, 100)), 0).toFixed(4),
    };
  });
}

export interface SalaryTaxInput {
  residency: 'resident' | 'non_resident';
  /** Taxable salary in KHR before allowances. */
  taxableKhr: DecimalInput;
  dependents: number;
  /** Employee contributions that reduce the base, in KHR. */
  deductibleContributionsKhr?: DecimalInput;
  fringeBenefitsKhr?: DecimalInput;
  resident: { brackets: Bracket[]; dependentAllowance: string };
  nonResidentRate: string;
  fringeBenefitRate: string;
}

export function salaryTax(input: SalaryTaxInput) {
  const fbt = round(mul(input.fringeBenefitsKhr ?? 0, div(input.fringeBenefitRate, 100)), 0).toFixed(4);
  if (input.residency === 'non_resident') {
    const base = dec(input.taxableKhr);
    return { taxBaseKhr: base.toFixed(4), salaryTaxKhr: round(mul(base, div(input.nonResidentRate, 100)), 0).toFixed(4), fringeBenefitTaxKhr: fbt };
  }
  const allowance = mul(input.dependents, input.resident.dependentAllowance);
  const base = max(sub(sub(input.taxableKhr, input.deductibleContributionsKhr ?? 0), allowance), 0);
  return { taxBaseKhr: base.toFixed(4), salaryTaxKhr: progressiveTax(base, input.resident.brackets), fringeBenefitTaxKhr: fbt };
}

export { add, sum };
