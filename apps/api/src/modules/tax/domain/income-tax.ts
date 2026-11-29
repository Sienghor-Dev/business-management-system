import { BusinessRuleError, addDays, dec, gt, max, min, monthRange, mul, roundToCurrency, sub, sum, toMoney, type DecimalInput } from '@bms/shared';

/**
 * Prepayment of tax on income (PToI) and annual settlement — pure rules (Phase 8, F-13).
 *
 * Every rate, due day, applicability list and carry-forward limit comes from a configured,
 * effective-dated rule row passed in by the caller. Nothing here knows a statutory number.
 */

export interface IncomeTaxRule {
  id: string;
  kind: 'prepayment' | 'minimum_tax';
  rate: string;
  paymentDueDay: number | null;
  applicableClasses: string[];
  applicableRegimes: string[];
  creditCarryForwardYears: number | null;
  creditableAgainstMinimumTax: boolean;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface IncomeTaxExemption {
  id: string;
  kind: 'qip_tax_holiday' | 'statutory_exemption';
  effectiveFrom: string;
  effectiveTo: string | null;
  exemptsPrepayment: boolean;
  exemptsMinimumTax: boolean;
}

export interface IncomeTaxProfile {
  taxpayerClass: string;
  incomeTaxRegime: string;
  prepaymentEnabled: boolean;
  prepaymentEnabledFrom: string | null;
  subjectToMinimumTax: boolean;
}

/** The rule of a kind in force on a date (latest effectiveFrom ≤ date whose effectiveTo is open or ≥ date). */
export function ruleInForce<R extends Pick<IncomeTaxRule, 'kind' | 'effectiveFrom' | 'effectiveTo'>>(rules: R[], kind: R['kind'], date: string): R | null {
  return (
    rules
      .filter((r) => r.kind === kind && r.effectiveFrom <= date && (!r.effectiveTo || r.effectiveTo >= date))
      .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0] ?? null
  );
}

/** "YYYY-MM" → first and last day of that month. */
export function monthBounds(month: string): { from: string; to: string } {
  const m = /^(\d{4})-(\d{2})$/.exec(month);
  if (!m || Number(m[2]) < 1 || Number(m[2]) > 12) throw new BusinessRuleError('Month must be YYYY-MM');
  return monthRange(Number(m[1]), Number(m[2]));
}

/** Payment deadline: the configured day of the month after the tax month. */
export function prepaymentDueDate(month: string, dueDay: number): string {
  const { to } = monthBounds(month);
  const next = addDays(to, 1); // first day of the following month
  return `${next.slice(0, 8)}${String(dueDay).padStart(2, '0')}`;
}

/**
 * Split a month into the date ranges NOT covered by an exemption of the given effect. Exemptions are
 * inclusive on both ends; an open end means "until further notice".
 */
export function taxableRanges(from: string, to: string, exemptions: IncomeTaxExemption[], effect: 'exemptsPrepayment' | 'exemptsMinimumTax') {
  const covering = exemptions
    .filter((e) => e[effect] && e.effectiveFrom <= to && (!e.effectiveTo || e.effectiveTo >= from))
    .map((e) => ({ from: e.effectiveFrom < from ? from : e.effectiveFrom, to: !e.effectiveTo || e.effectiveTo > to ? to : e.effectiveTo }))
    .sort((a, b) => a.from.localeCompare(b.from));
  const out: { from: string; to: string }[] = [];
  let cursor = from;
  for (const c of covering) {
    if (c.from > cursor) out.push({ from: cursor, to: addDays(c.from, -1) });
    if (addDays(c.to, 1) > cursor) cursor = addDays(c.to, 1);
  }
  if (cursor <= to) out.push({ from: cursor, to });
  const days = (r: { from: string; to: string }) => Math.round((Date.parse(r.to) - Date.parse(r.from)) / 86400000) + 1;
  const exemptDays = days({ from, to }) - out.reduce((n, r) => n + days(r), 0);
  return { ranges: out, exemptDays };
}

/** Why a business owes no prepayment for a month, or null when it does. */
export function prepaymentApplicability(profile: IncomeTaxProfile, rule: IncomeTaxRule | null, month: string): string | null {
  const { to } = monthBounds(month);
  if (!profile.prepaymentEnabled) return 'Prepayment of tax on income is not enabled for this business (Tax settings)';
  if (profile.prepaymentEnabledFrom && profile.prepaymentEnabledFrom > to) return `Prepayment of tax on income applies from ${profile.prepaymentEnabledFrom}`;
  if (!rule) return `No prepayment rule is configured for ${month}`;
  if (!rule.applicableRegimes.includes(profile.incomeTaxRegime)) return `The ${profile.incomeTaxRegime.replace('_', ' ')} regime is not subject to the configured prepayment rule`;
  if (!rule.applicableClasses.includes(profile.taxpayerClass)) return `Taxpayer class "${profile.taxpayerClass}" is not subject to the configured prepayment rule`;
  if (rule.paymentDueDay === null) return 'The prepayment rule has no payment due day';
  return null;
}

/** Monthly prepayment = turnover base × configured rate, rounded to the base currency's minor unit. */
export function prepaymentAmount(input: { salesNet: DecimalInput; otherTaxes: DecimalInput; otherRevenue: DecimalInput; rate: string; currency: string }) {
  const turnoverBase = toMoney(sum([input.salesNet, input.otherTaxes, input.otherRevenue]));
  // A month whose refunds exceed its sales has no negative prepayment.
  const amount = gt(turnoverBase, 0) ? toMoney(roundToCurrency(mul(turnoverBase, dec(input.rate).div(100)), input.currency)) : '0.0000';
  return { turnoverBase, amount };
}

export interface CreditLot {
  originYear: number;
  amount: string;
}

export interface SettlementInput {
  taxYear: number;
  currency: string;
  turnover: DecimalInput;
  taxOnIncome: DecimalInput;
  /** Minimum tax rule in force at year end (null = none configured). */
  minimumTaxRule: Pick<IncomeTaxRule, 'rate'> | null;
  subjectToMinimumTax: boolean;
  /** The whole year is covered by a minimum-tax exemption (e.g. a QIP tax holiday). */
  minimumTaxExempt: boolean;
  prepaymentRule: Pick<IncomeTaxRule, 'creditCarryForwardYears' | 'creditableAgainstMinimumTax'> | null;
  /** Prepayments paid for months of this tax year. */
  prepaymentsPaid: DecimalInput;
  /** Credit lots remaining after the previous settlement. */
  broughtForward: CreditLot[];
}

/**
 * Annual settlement. Tax due is the greater of the tax on income and (when the business is subject
 * to it) the minimum tax. Prepayment credits are applied oldest first (FIFO); lots older than the
 * configured carry-forward period expire before they are applied; the rest is carried forward.
 */
export function settleAnnualTax(input: SettlementInput) {
  if (dec(input.taxOnIncome).lt(0)) throw new BusinessRuleError('Tax on income cannot be negative');
  const minimumApplies = input.subjectToMinimumTax && !input.minimumTaxExempt;
  if (minimumApplies && !input.minimumTaxRule) throw new BusinessRuleError(`No minimum tax rule is configured for ${input.taxYear}`);
  const minimumTax = minimumApplies ? toMoney(roundToCurrency(mul(max(input.turnover, 0), dec(input.minimumTaxRule!.rate).div(100)), input.currency)) : '0.0000';
  const taxOnIncome = toMoney(input.taxOnIncome);
  const taxDue = toMoney(max(taxOnIncome, minimumTax));
  const minimumBinds = gt(minimumTax, taxOnIncome);

  const limit = input.prepaymentRule?.creditCarryForwardYears ?? null;
  const expired = limit === null ? [] : input.broughtForward.filter((l) => input.taxYear - l.originYear > limit);
  const usable = [...input.broughtForward.filter((l) => !expired.includes(l)), ...(gt(input.prepaymentsPaid, 0) ? [{ originYear: input.taxYear, amount: toMoney(input.prepaymentsPaid) }] : [])]
    .sort((a, b) => a.originYear - b.originYear);

  // When the minimum tax binds and credits may not be set against it, they cover the tax on income only.
  const creditable = minimumBinds && input.prepaymentRule && !input.prepaymentRule.creditableAgainstMinimumTax ? taxOnIncome : taxDue;
  let remainingToApply = dec(min(creditable, sum(usable.map((l) => l.amount))));
  const creditApplied = toMoney(remainingToApply);
  const lots: CreditLot[] = [];
  for (const lot of usable) {
    const used = min(lot.amount, remainingToApply);
    remainingToApply = remainingToApply.minus(used);
    const left = sub(lot.amount, used);
    if (gt(left, 0)) lots.push({ originYear: lot.originYear, amount: toMoney(left) });
  }
  return {
    minimumTax,
    taxOnIncome,
    taxDue,
    minimumTaxBinds: minimumBinds,
    creditBroughtForward: toMoney(sum(input.broughtForward.map((l) => l.amount))),
    creditExpired: toMoney(sum(expired.map((l) => l.amount))),
    creditApplied,
    balancePayable: toMoney(sub(taxDue, creditApplied)),
    creditCarriedForward: toMoney(sum(lots.map((l) => l.amount))),
    creditLots: lots,
  };
}
