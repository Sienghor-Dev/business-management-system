import { and, desc, eq, lte } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { BusinessRuleError } from '@bms/shared';

/** Latest rate on or before `date`: 1 `from` = rate `to`. */
export async function findExchangeRate(db: DbExecutor, organizationId: string, from: string, to: string, date: string): Promise<string> {
  if (from === to) return '1';
  const [row] = await db
    .select({ rate: tables.exchangeRates.rate })
    .from(tables.exchangeRates)
    .where(and(eq(tables.exchangeRates.organizationId, organizationId), eq(tables.exchangeRates.fromCurrency, from), eq(tables.exchangeRates.toCurrency, to), lte(tables.exchangeRates.rateDate, date)))
    .orderBy(desc(tables.exchangeRates.rateDate))
    .limit(1);
  if (!row) throw new BusinessRuleError(`No ${from}→${to} exchange rate is set. Add one in Settings → Exchange rates or enter the rate.`);
  return row.rate;
}
