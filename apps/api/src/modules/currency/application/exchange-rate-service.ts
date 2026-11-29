import { BusinessRuleError, NotFoundError, dec, toBusinessDate } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { ExchangeRateRepository } from '../infrastructure/exchange-rate-repository';
import { findExchangeRate } from '../infrastructure/exchange-rates';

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
