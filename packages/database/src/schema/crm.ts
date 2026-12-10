import { sql } from 'drizzle-orm';
import { bigint, boolean, check, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, money, pk, tstz, updatedAt } from './_helpers';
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

/** Customer groups (free with customer profiles): named lists of customers, e.g. VIP, Wholesale, Office lunch. */
export const customerGroups = pgTable(
  'customer_groups',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('customer_groups_unique_name').on(t.organizationId, sql`lower(${t.name})`)],
);

export const customerGroupMembers = pgTable(
  'customer_group_members',
  {
    groupId: uuid()
      .notNull()
      .references(() => customerGroups.id, { onDelete: 'cascade' }),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    addedAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.customerId] }), index().on(t.customerId)],
);

/**
 * The business's Telegram bot (Pro: customer messaging). The token is kept sealed (AES-GCM with a key from the
 * server's secret); Telegram calls the webhook with `webhookSecret` so only it can post there.
 */
export const telegramBots = pgTable('telegram_bots', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  botId: text().notNull(),
  username: text().notNull(),
  tokenSealed: text().notNull(),
  webhookSecret: text().notNull(),
  connectedBy: text().references(() => user.id),
  connectedAt: createdAt(),
});

/** A message to customers on Telegram: everyone linked, a group, or one customer. Sent in batches. */
export const customerMessages = pgTable(
  'customer_messages',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    body: text().notNull(),
    audience: jsonb().$type<{ kind: 'all' | 'group' | 'customer'; groupId?: string; customerId?: string; label: string }>().notNull(),
    /** sending → sent (every recipient tried). A receipt is a message of one. */
    status: text().$type<'sending' | 'sent'>().notNull().default('sending'),
    kind: text().$type<'message' | 'receipt'>().notNull().default('message'),
    total: integer().notNull().default(0),
    sent: integer().notNull().default(0),
    failed: integer().notNull().default(0),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
    finishedAt: tstz(),
  },
  (t) => [index().on(t.organizationId, t.createdAt)],
);

export const customerMessageRecipients = pgTable(
  'customer_message_recipients',
  {
    messageId: uuid()
      .notNull()
      .references(() => customerMessages.id, { onDelete: 'cascade' }),
    customerId: uuid()
      .notNull()
      .references(() => customers.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    chatId: text().notNull(),
    status: text().$type<'pending' | 'sent' | 'failed'>().notNull().default('pending'),
    error: text(),
    sentAt: tstz(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.customerId] }), index().on(t.messageId, t.status)],
);
