import { and, desc, eq, lte, or } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { BusinessRuleError, dec, type Big, type DecimalInput } from '@bms/shared';

export interface FoundRate {
  /** 1 `from` = rate `to`. */
  rate: string;
  /** Date of the saved rate this comes from. */
  rateDate: string;
  /** True when derived from the saved rate in the other direction (1 ÷ rate). */
  inverse: boolean;
  /** The rate as saved (in its own direction). */
  saved: string;
}

/** NUMERIC(24,10) keeps 10 decimals: enough for 1 ÷ 4,100 to convert riel amounts to the cent. */
const RATE_DECIMALS = 10;

/**
 * Latest rate on or before `date`. One saved rate serves both directions: "1 USD = 4,100 KHR" also answers
 * KHR→USD as 1 ÷ 4,100. When both directions are saved, the more recent one wins (the direct one on a tie).
 */
export async function lookupExchangeRate(db: DbExecutor, organizationId: string, from: string, to: string, date: string): Promise<FoundRate | null> {
  if (from === to) return { rate: '1', rateDate: date, inverse: false, saved: '1' };
  const r = tables.exchangeRates;
  const rows = await db
    .select({ from: r.fromCurrency, rate: r.rate, rateDate: r.rateDate })
    .from(r)
    .where(and(eq(r.organizationId, organizationId), lte(r.rateDate, date), or(and(eq(r.fromCurrency, from), eq(r.toCurrency, to)), and(eq(r.fromCurrency, to), eq(r.toCurrency, from)))))
    .orderBy(desc(r.rateDate))
    .limit(2);
  if (!rows.length) return null;
  const best = rows.length === 2 && rows[1]!.rateDate === rows[0]!.rateDate && rows[1]!.from === from ? rows[1]! : rows[0]!;
  if (best.from === from) return { rate: best.rate, rateDate: best.rateDate, inverse: false, saved: best.rate };
  return { rate: dec(1).div(dec(best.rate)).round(RATE_DECIMALS, 1).toFixed(RATE_DECIMALS), rateDate: best.rateDate, inverse: true, saved: best.rate };
}

/**
 * Convert with the saved rate in its own direction: × rate when saved from→to, ÷ rate when saved to→from.
 * (Dividing by 4,100 is exact where multiplying by a rounded 0.0002439024 is not.)
 */
export function convertWith(found: FoundRate, amount: DecimalInput): Big {
  return found.inverse ? dec(amount).div(dec(found.saved)) : dec(amount).times(dec(found.rate));
}

/** Latest rate on or before `date`: 1 `from` = rate `to`. Refuses when no rate exists in either direction. */
export async function findExchangeRate(db: DbExecutor, organizationId: string, from: string, to: string, date: string): Promise<string> {
  const found = await lookupExchangeRate(db, organizationId, from, to, date);
  if (!found) throw new BusinessRuleError(`No ${from}→${to} exchange rate is set. Add one in Settings → Exchange rates or enter the rate.`);
  return found.rate;
}
