import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, pgTable, text, uuid } from 'drizzle-orm/pg-core';
import { createdAt, money, pk, updatedAt } from './_helpers';
import { user } from './identity';
import { organizations } from './tenancy';
import { customers } from './finance';
import { saleRefunds, sales } from './sales';

/** Loyalty rules of a business (CRM & Loyalty add-on). Amounts are in the base currency. */
export const loyaltySettings = pgTable(
  'loyalty_settings',
  {
    organizationId: uuid()
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    enabled: boolean().notNull().default(false),
    /** Spending that earns one point, e.g. 1000 (៛) or 1 ($). */
    spendPerPoint: money().notNull(),
    /** Discount one point gives when redeemed. */
    pointValue: money().notNull(),
    minRedeemPoints: integer().notNull().default(0),
    updatedBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check('loyalty_settings_amounts', sql`spend_per_point > 0 AND point_value > 0`),
    check('loyalty_settings_min', sql`min_redeem_points >= 0`),
  ],
);

/** Every change to a customer's points. `points` is signed; `balance_after` is the customer's balance after it. */
export const loyaltyTransactions = pgTable(
  'loyalty_transactions',
  {
    id: pk(),
    /** Insertion order: several entries can share a timestamp (a void returns and takes back points at once). */
    seq: bigint({ mode: 'number' }).generatedAlwaysAsIdentity(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    type: text().$type<'earn' | 'redeem' | 'earn_reversal' | 'redeem_reversal' | 'adjustment'>().notNull(),
    points: integer().notNull(),
    balanceAfter: integer().notNull(),
    saleId: uuid().references(() => sales.id),
    refundId: uuid().references(() => saleRefunds.id),
    note: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.organizationId, t.customerId, t.createdAt),
    index().on(t.saleId),
    check('loyalty_transactions_points', sql`points <> 0`),
    check('loyalty_transactions_type', sql`type IN ('earn', 'redeem', 'earn_reversal', 'redeem_reversal', 'adjustment')`),
  ],
);
