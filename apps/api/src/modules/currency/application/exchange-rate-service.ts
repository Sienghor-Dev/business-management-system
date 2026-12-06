import { BusinessRuleError, NotFoundError, dec, quotePair, secondCurrencyFor, toBusinessDate } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { ExchangeRateRepository } from '../infrastructure/exchange-rate-repository';
import { can } from '../../../shared/context';
import { findExchangeRate, lookupExchangeRate } from '../infrastructure/exchange-rates';

export class ExchangeRateService {
  constructor(private readonly scope: ServiceScope) {}
  private get repo() {
    return new ExchangeRateRepository(this.scope.db, this.scope.tenant.organizationId);
  }

  list() {
    return this.repo.list();
  }

  async current(from: string, to?: string) {
    const t = this.scope.tenant;
    const target = to ?? t.organization.baseCurrency;
    const rate = await findExchangeRate(this.scope.db, t.organizationId, from, target, toBusinessDate(new Date(), t.organization.timezone)).catch(() => null);
    return { from, to: target, rate };
  }

  /**
   * The rate the till uses today for the business's two cash currencies, quoted dollar first
   * ("1 USD = 4,100 KHR"), whether it was set today, and whether this user may set it.
   */
  async today() {
    const t = this.scope.tenant;
    const base = t.organization.baseCurrency;
    const second = secondCurrencyFor(base);
    const date = toBusinessDate(new Date(), t.organization.timezone);
    const canSet = can(t, 'settings.manage') || can(t, 'sales.discount');
    if (!second) return { base, second: null, from: null, to: null, rate: null, rateDate: null, isToday: false, today: date, canSet };
    const [from, to] = quotePair(base, second);
    const found = await lookupExchangeRate(this.scope.db, t.organizationId, from, to, date);
    return { base, second, from, to, rate: found?.rate ?? null, rateDate: found?.rateDate ?? null, isToday: found?.rateDate === date, today: date, canSet };
  }

  async set(input: { fromCurrency: string; toCurrency: string; rate: string; rateDate: string }) {
    if (input.fromCurrency === input.toCurrency) throw new BusinessRuleError('Choose two different currencies');
    if (dec(input.rate).lte(0)) throw new BusinessRuleError('The rate must be greater than zero');
    return this.scope.db.transaction(async (tx) => {
      const row = await new ExchangeRateRepository(tx, this.scope.tenant.organizationId).upsert({ ...input, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'exchange_rate.set', entityType: 'exchange_rate', entityId: row.id, summary: `1 ${input.fromCurrency} = ${input.rate} ${input.toCurrency} from ${input.rateDate}` });
      return row;
    });
  }

  async remove(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const row = await new ExchangeRateRepository(tx, this.scope.tenant.organizationId).delete(id);
      if (!row) throw new NotFoundError('Exchange rate');
      await audit(tx, this.scope, { action: 'exchange_rate.deleted', entityType: 'exchange_rate', entityId: id, summary: `Removed rate 1 ${row.fromCurrency} = ${row.rate} ${row.toCurrency} (${row.rateDate})` });
    });
  }
}
