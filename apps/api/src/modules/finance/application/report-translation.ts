import { BusinessRuleError, currencyDecimals, dec, quotePair, secondCurrencyFor, toBusinessDate } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { ExchangeRateRepository } from '../../currency/infrastructure/exchange-rate-repository';
import { lookupExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { averageRate, converter, type Converter } from '../domain/translation';

/** How a statement shown in another currency was converted (always shown with it). */
export interface TranslationInfo {
  currency: string;
  baseCurrency: string;
  method: 'average' | 'closing';
  /** Quoted rate: 1 `from` = `rate` `to`. */
  from: string;
  to: string;
  rate: string;
  /** Closing: date of the saved rate. Average: days averaged. */
  rateDate?: string;
  days?: number;
}

/**
 * Statements in the business's other currency (Plan B6): P&L at the period's average rate, the balance
 * sheet at the closing rate (IAS 21 presentation). Display only — nothing is posted or stored.
 */
export class ReportTranslation {
  constructor(private readonly scope: ServiceScope) {}
  private get base() {
    return this.scope.tenant.organization.baseCurrency;
  }

  /** The display currency to translate into, or null to show the books as they are. */
  target(display: string | undefined) {
    if (!display || display === this.base) return null;
    if (display !== secondCurrencyFor(this.base)) throw new BusinessRuleError(`Reports can be shown in ${this.base} or ${secondCurrencyFor(this.base) ?? this.base}, not ${display}`);
    return display;
  }

  private make(display: string, rate: string, extra: Partial<TranslationInfo>, method: TranslationInfo['method']): { convert: Converter; info: TranslationInfo } {
    const [from, to] = quotePair(this.base, display);
    return { convert: converter(this.base, { from, to, rate }, currencyDecimals(display)), info: { currency: display, baseCurrency: this.base, method, from, to, rate, ...extra } };
  }

  async closing(display: string, asOf: string) {
    const [from, to] = quotePair(this.base, display);
    // Looked up in the quoted direction (dollar first), whichever way it was saved.
    const found = await lookupExchangeRate(this.scope.db, this.scope.tenant.organizationId, from, to, asOf);
    if (!found) throw new BusinessRuleError(`No ${from}/${to} rate is saved on or before ${asOf}. Add one in Settings → Exchange rates.`);
    return this.make(display, dec(found.rate).toString(), { rateDate: found.rateDate }, 'closing');
  }

  async average(display: string, from: string, to: string) {
    const [qFrom] = quotePair(this.base, display);
    const today = toBusinessDate(new Date(), this.scope.tenant.organization.timezone);
    const end = to < today ? to : today; // future days have no rate yet
    const rows = await new ExchangeRateRepository(this.scope.db, this.scope.tenant.organizationId).between(this.base, display, end);
    // One rate per day, quoted dollar first; a rate saved the quoted way wins over the inverse on the same day.
    const byDate = new Map<string, { rate: string; direct: boolean }>();
    for (const r of rows) {
      const direct = r.fromCurrency === qFrom;
      const rate = direct ? r.rate : dec(1).div(r.rate).toString();
      const prev = byDate.get(r.rateDate);
      if (!prev || (direct && !prev.direct)) byDate.set(r.rateDate, { rate, direct });
    }
    const avg = averageRate([...byDate.entries()].map(([date, v]) => ({ date, rate: v.rate })), from, end);
    if (!avg) throw new BusinessRuleError(`No ${display} rate is saved for ${from} – ${to}. Add one in Settings → Exchange rates.`);
    return this.make(display, avg.rate, { days: avg.days }, 'average');
  }
}
