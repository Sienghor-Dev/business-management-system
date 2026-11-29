import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, money, pk, tstz, updatedAt } from './_helpers';
import { user } from './identity';
import { organizations } from './tenancy';

export const modules = pgTable('modules', {
  id: pk(),
  code: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  status: text().$type<'available' | 'coming_soon' | 'retired'>().notNull().default('available'),
  isCore: boolean().notNull().default(false),
  sortOrder: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const features = pgTable('features', {
  id: pk(),
  code: text().notNull().unique(),
  moduleId: uuid()
    .notNull()
    .references(() => modules.id),
  name: text().notNull(),
  description: text(),
});

/** A package (bundle) or an individually purchasable module. */
export const plans = pgTable('plans', {
  id: pk(),
  code: text().notNull().unique(),
  name: text().notNull(),
  description: text(),
  /** The plan every new business receives. Exactly one active default is expected. */
  isDefault: boolean().notNull().default(false),
  /** Add-ons are purchased on top of a base plan. */
  isAddon: boolean().notNull().default(false),
  isPublic: boolean().notNull().default(true),
  trialDays: integer().notNull().default(0),
  graceDays: integer().notNull().default(7),
  status: text().$type<'active' | 'archived'>().notNull().default('active'),
  sortOrder: integer().notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const planPrices = pgTable(
  'plan_prices',
  {
    id: pk(),
    planId: uuid()
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    currency: text().notNull(),
    amount: money().notNull(),
    interval: text().$type<'month' | 'year'>().notNull(),
    intervalCount: integer().notNull().default(1),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.planId)],
);

export const planFeatures = pgTable(
  'plan_features',
  {
    planId: uuid()
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    featureId: uuid()
      .notNull()
      .references(() => features.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.planId, t.featureId] })],
);

/** Usage limits. limit_value NULL = unlimited. */
export const planLimits = pgTable(
  'plan_limits',
  {
    planId: uuid()
      .notNull()
      .references(() => plans.id, { onDelete: 'cascade' }),
    limitKey: text().notNull(),
    limitValue: integer(),
  },
  (t) => [primaryKey({ columns: [t.planId, t.limitKey] })],
);

export type SubscriptionStatusDb = 'free' | 'trial' | 'active' | 'pending' | 'past_due' | 'grace_period' | 'cancelled' | 'expired';

export const subscriptions = pgTable(
  'subscriptions',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    priceId: uuid().references(() => planPrices.id),
    status: text().$type<SubscriptionStatusDb>().notNull(),
    currentPeriodStart: tstz(),
    currentPeriodEnd: tstz(),
    trialEndsAt: tstz(),
    graceEndsAt: tstz(),
    cancelAtPeriodEnd: boolean().notNull().default(false),
    cancelledAt: tstz(),
    /** Billing provider abstraction: 'manual' until a gateway is chosen. */
    provider: text().notNull().default('manual'),
    providerReference: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.organizationId),
    // One live subscription per plan per organization.
    uniqueIndex('subscriptions_one_live_per_plan')
      .on(t.organizationId, t.planId)
      .where(sql`status NOT IN ('cancelled', 'expired')`),
  ],
);

export const subscriptionEvents = pgTable(
  'subscription_events',
  {
    id: pk(),
    subscriptionId: uuid()
      .notNull()
      .references(() => subscriptions.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    eventType: text().notNull(),
    fromStatus: text(),
    toStatus: text(),
    actorUserId: text().references(() => user.id),
    note: text(),
    data: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.createdAt)],
);

export const organizationFeatureOverrides = pgTable(
  'organization_feature_overrides',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    featureId: uuid()
      .notNull()
      .references(() => features.id, { onDelete: 'cascade' }),
    mode: text().$type<'grant' | 'revoke'>().notNull(),
    expiresAt: tstz(),
    reason: text().notNull(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.featureId)],
);

/** Plan-change requests raised by businesses for platform admins to action (until a billing provider exists). */
export const subscriptionRequests = pgTable(
  'subscription_requests',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    planId: uuid()
      .notNull()
      .references(() => plans.id),
    status: text().$type<'open' | 'fulfilled' | 'rejected'>().notNull().default('open'),
    note: text(),
    requestedBy: text().references(() => user.id),
    resolvedBy: text().references(() => user.id),
    resolvedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.status, t.createdAt)],
);
