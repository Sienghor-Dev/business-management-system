import { numeric, timestamp, uuid } from 'drizzle-orm/pg-core';

/** NUMERIC(19,4) — monetary amounts. */
export const money = () => numeric({ precision: 19, scale: 4 });
/** NUMERIC(20,6) — quantities. */
export const quantity = () => numeric({ precision: 20, scale: 6 });
/** NUMERIC(24,8) — unit costs and averages that need more precision than documents. */
export const unitCost = () => numeric({ precision: 24, scale: 8 });
/** NUMERIC(24,10) — exchange rates. */
export const fxRate = () => numeric({ precision: 24, scale: 10 });
/** NUMERIC(9,6) — percentage rates (10.000000 = 10%). */
export const percent = () => numeric({ precision: 9, scale: 6 });

export const pk = () => uuid().primaryKey().defaultRandom();
export const tstz = () => timestamp({ withTimezone: true, mode: 'date' });
export const createdAt = () => tstz().notNull().defaultNow();
export const updatedAt = () => tstz().notNull().defaultNow().$onUpdate(() => new Date());
