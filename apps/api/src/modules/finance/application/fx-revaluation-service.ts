import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, abs, addDays, currencyDecimals, dec, neg, quotePair, round, sum, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { convertWith, lookupExchangeRate, type FoundRate } from '../../currency/infrastructure/exchange-rates';
import { FxRevaluationRepository } from '../infrastructure/fx-revaluation-repository';
import { PeriodRepository } from '../infrastructure/period-repository';
import { PostingService } from './posting-service';

/** A closing rate as people quote it ("1 USD = 4,100 KHR") and where it came from. */
export interface ClosingRate { currency: string; from: string; to: string; rate: string | null; rateDate: string | null; source: 'saved' | 'entered' | 'missing' }

/**
 * Month-end revaluation of foreign-currency balances (IAS 21; Plan B5). Monetary balances held in another
 * currency (cash, bank, receivables, payables…) are valued at the closing rate; the difference to their
 * carrying amount is posted as unrealised exchange gain/loss on the period's last day and reversed on the
 * first day of the next period, so the next month-end starts again from the original amounts. Running it
 * again in the same period posts only what is still different.
 */
export class FxRevaluationService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }
  private get base() {
    return this.t.organization.baseCurrency;
  }

  private async period(db: DbExecutor, id: string) {
    const p = await new PeriodRepository(db, this.t.organizationId).find(id);
    if (!p) throw new NotFoundError('Accounting period');
    return p;
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new FxRevaluationRepository(db, this.t.organizationId);
  }

  /** Closing rate per currency: the one entered, else the latest saved on or before the date. */
  private async closingRates(db: DbExecutor, currencies: string[], date: string, entered: { currency: string; rate: string }[] = []) {
    const out = new Map<string, { quote: ClosingRate; found: FoundRate | null }>();
    for (const currency of currencies) {
      const [from, to] = quotePair(this.base, currency);
      const given = entered.find((r) => r.currency === currency);
      if (given) {
        if (!dec(given.rate).gt(0)) throw new BusinessRuleError(`The ${currency} rate must be greater than zero`);
        // Entered as quoted (1 from = rate to); convert in that direction exactly.
        const found: FoundRate = from === currency
          ? { rate: given.rate, rateDate: date, inverse: false, saved: given.rate }
          : { rate: dec(1).div(given.rate).round(10, 1).toFixed(10), rateDate: date, inverse: true, saved: given.rate };
        out.set(currency, { quote: { currency, from, to, rate: given.rate, rateDate: date, source: 'entered' }, found });
        continue;
      }
      const found = await lookupExchangeRate(db, this.t.organizationId, currency, this.base, date);
      const quote = found ? (from === currency ? found.rate : found.saved) : null;
      out.set(currency, { quote: { currency, from, to, rate: quote, rateDate: found?.rateDate ?? null, source: found ? 'saved' : 'missing' }, found });
    }
    return out;
  }

  private async compute(db: DbExecutor, periodId: string, entered?: { currency: string; rate: string }[]) {
    const p = await this.period(db, periodId);
    const rows = await this.repo(db).foreignBalances(p.endDate, this.base);
    const rates = await this.closingRates(db, [...new Set(rows.map((r) => r.currency))], p.endDate, entered);
    const decimals = currencyDecimals(this.base);
    const lines = rows.map((r) => {
      const found = rates.get(r.currency)!.found;
      const revalued = found ? round(convertWith(found, r.foreign_balance), decimals) : null;
      return {
        accountId: r.account_id, accountCode: r.code, accountName: r.account, partyType: r.party_type, partyId: r.party_id, partyName: r.party,
        currency: r.currency, foreignBalance: toMoney(r.foreign_balance), bookBalance: toMoney(r.book_balance), rate: found?.rate ?? null,
        revaluedBalance: revalued ? toMoney(revalued) : null, adjustment: revalued ? toMoney(revalued.minus(r.book_balance)) : null,
      };
    });
    const missing = [...rates.values()].filter((r) => !r.found).map((r) => r.quote.currency);
    const total = toMoney(sum(lines.map((l) => l.adjustment ?? '0')));
    return { period: p, date: p.endDate, rates: [...rates.values()].map((r) => r.quote), lines, total, missing };
  }

  /** What a revaluation would post at the period end, plus earlier runs for this period. */
  async preview(periodId: string, entered?: { currency: string; rate: string }[]) {
    const r = await this.compute(this.scope.db, periodId, entered);
    const history = await this.history(periodId);
    return { periodId, periodName: r.period.name, periodStatus: r.period.status, date: r.date, baseCurrency: this.base, rates: r.rates, missingRates: r.missing, lines: r.lines, totalAdjustment: r.total, history };
  }

  history(periodId: string) {
    return this.repo().history(periodId);
  }

  /** Post the revaluation on the period's last day and its reversal on the next day. */
  async post(periodId: string, entered?: { currency: string; rate: string }[]) {
    const id = await this.scope.db.transaction(async (tx) => {
      await new PeriodRepository(tx, this.t.organizationId).lock(periodId);
      const r = await this.compute(tx, periodId, entered);
      if (r.period.status === 'closed') throw new BusinessRuleError(`${r.period.name} is closed. Reopen it to revalue.`);
      if (r.missing.length) throw new BusinessRuleError(`Enter the closing rate for ${r.missing.join(', ')} (no rate is saved on or before ${r.date})`, { missingRates: r.missing });
      const changed = r.lines.filter((l) => !dec(l.adjustment!).eq(0));
      if (!changed.length) throw new BusinessRuleError('Nothing to revalue: foreign balances are already at the closing rate');
      const revId = crypto.randomUUID();
      const posting = new PostingService(tx, this.scope);
      const entry = await posting.post({
        date: r.date, entryType: 'adjustment', description: `Unrealised exchange difference — ${r.period.name} (${r.rates.filter((q) => q.rate).map((q) => `1 ${q.from} = ${Number(q.rate)} ${q.to}`).join(', ')})`,
        source: { type: 'fx_revaluation', id: revId, event: 'posted', ref: r.period.name },
        lines: [
          // The carrying amount moves; the foreign amount does not (foreign 0 on these lines).
          ...changed.map((l) => ({ account: { id: l.accountId }, amount: l.adjustment!, partyType: l.partyType, partyId: l.partyId, currency: l.currency, exchangeRate: l.rate!, foreignAmount: '0', description: `Revalued at closing rate (${l.currency})` })),
          { account: { key: 'fx_gain_loss' as const }, amount: neg(r.total), description: 'Unrealised exchange gain/loss' },
        ],
      });
      if (!entry) throw new BusinessRuleError('Nothing to revalue');
      const reversal = await posting.reverseEntry(entry.id, addDays(r.date, 1), `Reversal of unrealised exchange difference — ${r.period.name}`, { type: 'fx_revaluation', id: revId, event: 'reversed' });
      const rates = Object.fromEntries(r.rates.filter((q) => q.rate).map((q) => [q.currency, { from: q.from, to: q.to, rate: q.rate!, source: q.source as 'saved' | 'entered' }]));
      await this.repo(tx).insert(
        { id: revId, periodId, revaluationDate: r.date, rates, totalAdjustment: r.total, journalEntryId: entry.id, reversalEntryId: reversal.id, createdBy: this.t.userId },
        r.lines.map((l) => ({
          revaluationId: revId, accountId: l.accountId, partyType: l.partyType, partyId: l.partyId, currency: l.currency,
          foreignBalance: l.foreignBalance, bookBalance: l.bookBalance, rate: l.rate!, revaluedBalance: l.revaluedBalance!, adjustment: l.adjustment!,
        })),
      );
      const gain = dec(r.total);
      await audit(tx, this.scope, { action: 'fx_revaluation.posted', entityType: 'accounting_period', entityId: periodId, summary: `Foreign balances revalued at ${r.date}: unrealised ${gain.gte(0) ? 'gain' : 'loss'} ${toMoney(abs(gain))} ${this.base} (${entry.entryNo}, reversed ${addDays(r.date, 1)})` });
      return revId;
    });
    return { id, ...(await this.preview(periodId)) };
  }

  /** For the close checklist: are foreign balances at the closing rate (the rate of this period's last run, else the saved one)? */
  async checkItem(tx: DbExecutor, periodId: string) {
    const last = await this.repo(tx).lastRates(periodId);
    const entered = last ? Object.entries(last).filter(([, v]) => v.source === 'entered').map(([currency, v]) => ({ currency, rate: v.rate })) : [];
    const r = await this.compute(tx, periodId, entered);
    if (!r.lines.length) return null;
    if (r.missing.length) return { status: 'warning' as const, detail: `No closing rate for ${r.missing.join(', ')} on ${r.date}: enter it under Foreign-currency revaluation` };
    const off = sum(r.lines.map((l) => abs(l.adjustment ?? '0')));
    return off.eq(0)
      ? { status: 'ok' as const, detail: `Foreign balances are at the closing rate (${r.rates.map((q) => `1 ${q.from} = ${Number(q.rate)} ${q.to}`).join(', ')})` }
      : { status: 'warning' as const, detail: `Foreign balances are not at the closing rate: revaluation would post ${r.total} ${this.base}` };
  }
}
