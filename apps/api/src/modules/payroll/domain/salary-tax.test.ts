import { describe, expect, it } from 'vitest';
import { contributions, latestVersionPerCode, progressiveTax, salaryTax } from './salary-tax';

const BRACKETS = [
  { lowerBound: '0', upperBound: '1500000', rate: '0' },
  { lowerBound: '1500001', upperBound: '2000000', rate: '5' },
  { lowerBound: '2000001', upperBound: '8500000', rate: '10' },
  { lowerBound: '8500001', upperBound: '12500000', rate: '15' },
  { lowerBound: '12500001', upperBound: null, rate: '20' },
];
const cfg = { resident: { brackets: BRACKETS, dependentAllowance: '150000' }, nonResidentRate: '20', fringeBenefitRate: '20' };

describe('Cambodian tax on salary', () => {
  it.each([
    ['1500000', '0'],
    ['2000000', '25000'],
    ['3000000', '125000'],
    ['8500000', '675000'],
    ['10000000', '900000'],
    ['12500000', '1275000'],
    ['20000000', '2775000'],
  ])('resident monthly salary %s KHR → tax %s', (base, tax) => {
    expect(progressiveTax(base, BRACKETS)).toBe(`${tax}.0000`);
  });

  it('applies the dependent allowance for residents only', () => {
    const r = salaryTax({ ...cfg, residency: 'resident', taxableKhr: '3000000', dependents: 2 });
    expect(r.taxBaseKhr).toBe('2700000.0000');
    expect(r.salaryTaxKhr).toBe('95000.0000'); // 25,000 + 10% × 700,000
    const nr = salaryTax({ ...cfg, residency: 'non_resident', taxableKhr: '3000000', dependents: 2 });
    expect(nr.salaryTaxKhr).toBe('600000.0000');
  });

  it('never produces a negative base and taxes fringe benefits at 20%', () => {
    const r = salaryTax({ ...cfg, residency: 'resident', taxableKhr: '1000000', dependents: 9, fringeBenefitsKhr: '400000' });
    expect(r.taxBaseKhr).toBe('0.0000');
    expect(r.salaryTaxKhr).toBe('0.0000');
    expect(r.fringeBenefitTaxKhr).toBe('80000.0000');
  });

  it('NSSF pension uses the wage floor and ceiling', () => {
    const rules = [{ code: 'NSSF-PENSION', employeeRate: '2', employerRate: '2', wageFloor: '600000', wageCeiling: '1500000' }];
    expect(contributions('400000', rules)[0]).toMatchObject({ wageBase: '600000.0000', employee: '12000.0000' });
    expect(contributions('4000000', rules)[0]).toMatchObject({ wageBase: '1500000.0000', employee: '30000.0000', employer: '30000.0000' });
  });
});

describe('latestVersionPerCode (found while fixing audit F-11)', () => {
  it('keeps the latest effective version of each scheme whatever the input order', () => {
    const rows = [
      { code: 'NSSF-HC', effectiveFrom: '2026-11-01', v: 'new' },
      { code: 'NSSF-HC', effectiveFrom: '2016-01-01', v: 'old' },
      { code: 'NSSF-OR', effectiveFrom: '2008-01-01', v: 'old' },
      { code: 'NSSF-OR', effectiveFrom: '2026-11-01', v: 'new' },
    ];
    expect(latestVersionPerCode(rows).map((r) => `${r.code}:${r.v}`).sort()).toEqual(['NSSF-HC:new', 'NSSF-OR:new']);
    expect(latestVersionPerCode([...rows].reverse()).map((r) => r.v)).toEqual(['new', 'new']);
  });
});
