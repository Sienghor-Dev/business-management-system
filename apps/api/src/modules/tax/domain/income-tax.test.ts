import { describe, expect, it } from 'vitest';
import { prepaymentAmount, prepaymentApplicability, prepaymentDueDate, ruleInForce, settleAnnualTax, taxableRanges, type IncomeTaxExemption, type IncomeTaxRule } from './income-tax';

const rule = (over: Partial<IncomeTaxRule> = {}): IncomeTaxRule => ({
  id: 'r1', kind: 'prepayment', rate: '1', paymentDueDay: 20, applicableClasses: ['small', 'medium', 'large'], applicableRegimes: ['self_assessment'],
  creditCarryForwardYears: null, creditableAgainstMinimumTax: true, effectiveFrom: '2000-01-01', effectiveTo: null, ...over,
});
const profile = { taxpayerClass: 'small', incomeTaxRegime: 'self_assessment', prepaymentEnabled: true, prepaymentEnabledFrom: null, subjectToMinimumTax: false };
const holiday = (from: string, to: string | null, over: Partial<IncomeTaxExemption> = {}): IncomeTaxExemption => ({ id: 'e', kind: 'qip_tax_holiday', effectiveFrom: from, effectiveTo: to, exemptsPrepayment: true, exemptsMinimumTax: true, ...over });

describe('prepayment of tax on income — rules', () => {
  it('uses the configured rate, never a constant: 1% and a hypothetical 2% version', () => {
    expect(prepaymentAmount({ salesNet: '10000000', otherTaxes: 0, otherRevenue: 0, rate: '1', currency: 'KHR' })).toEqual({ turnoverBase: '10000000.0000', amount: '100000.0000' });
    expect(prepaymentAmount({ salesNet: '10000000', otherTaxes: 0, otherRevenue: 0, rate: '2', currency: 'KHR' }).amount).toBe('200000.0000');
  });

  it('includes non-VAT taxes and other revenue in the base; rounds to the currency minor unit', () => {
    expect(prepaymentAmount({ salesNet: '1234567', otherTaxes: '12345', otherRevenue: '50000', rate: '1', currency: 'KHR' })).toEqual({ turnoverBase: '1296912.0000', amount: '12969.0000' });
    expect(prepaymentAmount({ salesNet: '1234.56', otherTaxes: 0, otherRevenue: 0, rate: '1', currency: 'USD' }).amount).toBe('12.3500');
  });

  it('a month whose refunds exceed sales owes nothing (never a negative prepayment)', () => {
    expect(prepaymentAmount({ salesNet: '-5000', otherTaxes: 0, otherRevenue: 0, rate: '1', currency: 'KHR' })).toEqual({ turnoverBase: '-5000.0000', amount: '0.0000' });
  });

  it('picks the rule version in force for the month', () => {
    const rules = [rule({ id: 'old', rate: '1', effectiveTo: '2027-12-31' }), rule({ id: 'new', rate: '1.5', effectiveFrom: '2028-01-01' })];
    expect(ruleInForce(rules, 'prepayment', '2027-12-31')?.id).toBe('old');
    expect(ruleInForce(rules, 'prepayment', '2028-01-31')?.id).toBe('new');
    expect(ruleInForce(rules, 'minimum_tax', '2028-01-31')).toBeNull();
  });

  it('is never applied automatically: disabled, before the start date, wrong class or regime → not applicable', () => {
    expect(prepaymentApplicability({ ...profile, prepaymentEnabled: false }, rule(), '2026-10')).toMatch(/not enabled/);
    expect(prepaymentApplicability({ ...profile, prepaymentEnabledFrom: '2026-11-01' }, rule(), '2026-10')).toMatch(/applies from 2026-11-01/);
    expect(prepaymentApplicability({ ...profile, prepaymentEnabledFrom: '2026-11-01' }, rule(), '2026-11')).toBeNull();
    expect(prepaymentApplicability({ ...profile, taxpayerClass: 'unregistered' }, rule(), '2026-10')).toMatch(/unregistered/);
    expect(prepaymentApplicability({ ...profile, incomeTaxRegime: 'exempt_entity' }, rule(), '2026-10')).toMatch(/exempt entity/);
    expect(prepaymentApplicability(profile, null, '2026-10')).toMatch(/No prepayment rule/);
  });

  it('due date is the configured day of the following month (December → January)', () => {
    expect(prepaymentDueDate('2026-11', 20)).toBe('2026-12-20');
    expect(prepaymentDueDate('2026-12', 20)).toBe('2027-01-20');
    expect(prepaymentDueDate('2027-01', 15)).toBe('2027-02-15');
  });
});

describe('tax holidays and exemptions split the month', () => {
  it('no exemption → the whole month', () => {
    expect(taxableRanges('2026-03-01', '2026-03-31', [], 'exemptsPrepayment')).toEqual({ ranges: [{ from: '2026-03-01', to: '2026-03-31' }], exemptDays: 0 });
  });
  it('holiday ending mid-month → only the days after it are taxable', () => {
    expect(taxableRanges('2026-03-01', '2026-03-31', [holiday('2023-01-01', '2026-03-15')], 'exemptsPrepayment')).toEqual({ ranges: [{ from: '2026-03-16', to: '2026-03-31' }], exemptDays: 15 });
  });
  it('holiday starting mid-month → only the days before it are taxable; open-ended covers the rest', () => {
    expect(taxableRanges('2026-02-01', '2026-02-28', [holiday('2026-02-10', null)], 'exemptsPrepayment')).toEqual({ ranges: [{ from: '2026-02-01', to: '2026-02-09' }], exemptDays: 19 });
  });
  it('fully covered month → nothing taxable; an exemption that does not exempt prepayment is ignored', () => {
    expect(taxableRanges('2026-03-01', '2026-03-31', [holiday('2026-01-01', '2026-12-31')], 'exemptsPrepayment')).toEqual({ ranges: [], exemptDays: 31 });
    expect(taxableRanges('2026-03-01', '2026-03-31', [holiday('2026-01-01', '2026-12-31', { exemptsPrepayment: false })], 'exemptsPrepayment').exemptDays).toBe(0);
  });
  it('overlapping and adjacent exemptions merge', () => {
    const r = taxableRanges('2026-03-01', '2026-03-31', [holiday('2026-03-05', '2026-03-10'), holiday('2026-03-08', '2026-03-12'), holiday('2026-03-13', '2026-03-14')], 'exemptsPrepayment');
    expect(r).toEqual({ ranges: [{ from: '2026-03-01', to: '2026-03-04' }, { from: '2026-03-15', to: '2026-03-31' }], exemptDays: 10 });
  });
});

describe('annual settlement', () => {
  const base = { taxYear: 2027, currency: 'KHR', turnover: '120000000', minimumTaxRule: { rate: '1' }, subjectToMinimumTax: false, minimumTaxExempt: false, prepaymentRule: { creditCarryForwardYears: null, creditableAgainstMinimumTax: true }, broughtForward: [] };

  it('credits the year\'s prepayments against tax on income; the balance is payable', () => {
    const r = settleAnnualTax({ ...base, taxOnIncome: '3000000', prepaymentsPaid: '1200000' });
    expect(r).toMatchObject({ taxDue: '3000000.0000', creditApplied: '1200000.0000', balancePayable: '1800000.0000', creditCarriedForward: '0.0000', creditLots: [], minimumTax: '0.0000' });
  });

  it('unused credit (loss year) is carried forward as a lot of its year', () => {
    const r = settleAnnualTax({ ...base, taxOnIncome: '0', prepaymentsPaid: '1200000' });
    expect(r).toMatchObject({ taxDue: '0.0000', creditApplied: '0.0000', balancePayable: '0.0000', creditCarriedForward: '1200000.0000', creditLots: [{ originYear: 2027, amount: '1200000.0000' }] });
  });

  it('brought-forward credit is used oldest first', () => {
    const r = settleAnnualTax({ ...base, taxOnIncome: '1500000', prepaymentsPaid: '1200000', broughtForward: [{ originYear: 2025, amount: '500000.0000' }, { originYear: 2026, amount: '700000.0000' }] });
    expect(r.creditApplied).toBe('1500000.0000');
    // 500,000 (2025) + 700,000 (2026) fully used, then 300,000 of this year's 1,200,000.
    expect(r.creditLots).toEqual([{ originYear: 2027, amount: '900000.0000' }]);
    expect(r.creditBroughtForward).toBe('1200000.0000');
  });

  it('lots older than the configured carry-forward period expire before use', () => {
    const r = settleAnnualTax({ ...base, prepaymentRule: { creditCarryForwardYears: 3, creditableAgainstMinimumTax: true }, taxOnIncome: '100000', prepaymentsPaid: 0, broughtForward: [{ originYear: 2023, amount: '400000.0000' }, { originYear: 2024, amount: '300000.0000' }] });
    expect(r.creditExpired).toBe('400000.0000'); // 2027 − 2023 = 4 > 3
    expect(r.creditApplied).toBe('100000.0000');
    expect(r.creditLots).toEqual([{ originYear: 2024, amount: '200000.0000' }]);
  });

  it('minimum tax is a separate annual liability: the greater of tax on income and minimum tax is due', () => {
    const r = settleAnnualTax({ ...base, subjectToMinimumTax: true, taxOnIncome: '500000', prepaymentsPaid: '1200000' });
    expect(r).toMatchObject({ minimumTax: '1200000.0000', taxDue: '1200000.0000', minimumTaxBinds: true, creditApplied: '1200000.0000', balancePayable: '0.0000' });
    const higherToI = settleAnnualTax({ ...base, subjectToMinimumTax: true, taxOnIncome: '2000000', prepaymentsPaid: '1200000' });
    expect(higherToI).toMatchObject({ taxDue: '2000000.0000', minimumTaxBinds: false, balancePayable: '800000.0000' });
  });

  it('when credits are not creditable against minimum tax, they cover only the tax on income', () => {
    const r = settleAnnualTax({ ...base, subjectToMinimumTax: true, prepaymentRule: { creditCarryForwardYears: null, creditableAgainstMinimumTax: false }, taxOnIncome: '500000', prepaymentsPaid: '1200000' });
    expect(r).toMatchObject({ taxDue: '1200000.0000', creditApplied: '500000.0000', balancePayable: '700000.0000', creditCarriedForward: '700000.0000' });
  });

  it('a QIP tax holiday covering the year removes minimum tax; a business not subject to it never pays it', () => {
    expect(settleAnnualTax({ ...base, subjectToMinimumTax: true, minimumTaxExempt: true, taxOnIncome: '0', prepaymentsPaid: 0 }).minimumTax).toBe('0.0000');
    expect(settleAnnualTax({ ...base, taxOnIncome: '0', prepaymentsPaid: 0 }).minimumTax).toBe('0.0000');
  });

  it('refuses a minimum tax without a configured rule', () => {
    expect(() => settleAnnualTax({ ...base, subjectToMinimumTax: true, minimumTaxRule: null, taxOnIncome: '0', prepaymentsPaid: 0 })).toThrow(/minimum tax rule/);
  });
});
