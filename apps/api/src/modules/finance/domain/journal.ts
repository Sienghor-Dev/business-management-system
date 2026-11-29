import { BusinessRuleError, dec, isZero, neg, sum, toMoney, type DecimalInput } from '@bms/shared';

export interface DraftLine {
  accountId: string;
  debit: string;
  credit: string;
  description?: string | null;
  partyType?: 'customer' | 'supplier' | 'employee' | null;
  partyId?: string | null;
  taxCodeId?: string | null;
  currency: string;
  exchangeRate: string;
  foreignDebit: string;
  foreignCredit: string;
}

/** Signed amount helper: positive → debit, negative → credit. */
export function signed(accountId: string, amount: DecimalInput, base: Omit<DraftLine, 'accountId' | 'debit' | 'credit' | 'foreignDebit' | 'foreignCredit'> & { foreignAmount?: DecimalInput }): DraftLine {
  const a = dec(amount);
  const f = base.foreignAmount !== undefined ? dec(base.foreignAmount) : a;
  const { foreignAmount: _f, ...rest } = base;
  return {
    ...rest,
    accountId,
    debit: a.gt(0) ? toMoney(a) : '0.0000',
    credit: a.lt(0) ? toMoney(neg(a)) : '0.0000',
    foreignDebit: a.gt(0) ? toMoney(f.abs()) : '0.0000',
    foreignCredit: a.lt(0) ? toMoney(f.abs()) : '0.0000',
  };
}

/** Drop zero lines and verify the entry balances. */
export function finalizeLines(lines: DraftLine[]): { lines: DraftLine[]; total: string } {
  const kept = lines.filter((l) => !(isZero(l.debit) && isZero(l.credit)));
  for (const l of kept) {
    if (dec(l.debit).lt(0) || dec(l.credit).lt(0)) throw new BusinessRuleError('Journal amounts cannot be negative');
    if (!isZero(l.debit) && !isZero(l.credit)) throw new BusinessRuleError('A journal line is either a debit or a credit');
  }
  const debit = sum(kept.map((l) => l.debit));
  const credit = sum(kept.map((l) => l.credit));
  if (!debit.eq(credit)) {
    throw new BusinessRuleError(`Unbalanced journal: debits ${toMoney(debit)} ≠ credits ${toMoney(credit)}`, { debit: toMoney(debit), credit: toMoney(credit) }, 'UNBALANCED_JOURNAL');
  }
  return { lines: kept, total: toMoney(debit) };
}

/** Mirror lines for a reversal entry. */
export function reverseLines(lines: DraftLine[]): DraftLine[] {
  return lines.map((l) => ({ ...l, debit: l.credit, credit: l.debit, foreignDebit: l.foreignCredit, foreignCredit: l.foreignDebit }));
}

/** Merge lines that hit the same account/party/tax code on the same side (keeps journals readable). */
export function consolidate(lines: DraftLine[]): DraftLine[] {
  const map = new Map<string, DraftLine>();
  for (const l of lines) {
    const side = isZero(l.debit) ? 'C' : 'D';
    const key = [l.accountId, side, l.partyType ?? '', l.partyId ?? '', l.taxCodeId ?? '', l.currency, l.exchangeRate, l.description ?? ''].join('|');
    const prev = map.get(key);
    if (!prev) map.set(key, { ...l });
    else {
      prev.debit = toMoney(dec(prev.debit).plus(l.debit));
      prev.credit = toMoney(dec(prev.credit).plus(l.credit));
      prev.foreignDebit = toMoney(dec(prev.foreignDebit).plus(l.foreignDebit));
      prev.foreignCredit = toMoney(dec(prev.foreignCredit).plus(l.foreignCredit));
    }
  }
  return [...map.values()];
}
