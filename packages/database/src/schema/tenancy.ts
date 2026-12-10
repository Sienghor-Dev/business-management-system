import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, numeric, pgTable, primaryKey, text, uniqueIndex, uuid, bigint } from 'drizzle-orm/pg-core';
import { createdAt, pk, tstz, updatedAt } from './_helpers';
import { user } from './identity';

export const organizations = pgTable('organizations', {
  id: pk(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  legalName: text(),
  taxId: text(),
  country: text().notNull().default('KH'),
  baseCurrency: text().notNull().default('KHR'),
  timezone: text().notNull().default('Asia/Phnom_Penh'),
  phone: text(),
  email: text(),
  address: text(),
  industry: text(),
  status: text().$type<'active' | 'suspended'>().notNull().default('active'),
  onboardingCompletedAt: tstz(),
  createdBy: text().references(() => user.id),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export interface ThemeJson {
  primary: string;
  accent: string;
  neutral: 'slate' | 'zinc' | 'stone' | 'gray';
  radius: 'sharp' | 'default' | 'round';
  density: 'compact' | 'comfortable';
}

export const organizationSettings = pgTable('organization_settings', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  allowNegativeStock: boolean().notNull().default(false),
  lowStockNotifications: boolean().notNull().default(true),
  receiptHeader: text(),
  receiptFooter: text(),
  /** Service charge as a percentage of the items (0 = none), on open bills only or on every sale. */
  serviceChargePercent: numeric({ precision: 6, scale: 3 }).notNull().default('0'),
  serviceChargeScope: text().$type<'bills' | 'all'>().notNull().default('bills'),
  /** The till offers a tip when taking payment. */
  tipsEnabled: boolean().notNull().default(false),
  /** Sidebar items the business turned off (their paths, e.g. '/payroll'). Hides them from the menu for everyone. */
  hiddenMenus: jsonb().$type<string[]>().notNull().default([]),
  theme: jsonb().$type<ThemeJson>(),
  updatedAt: updatedAt(),
});

export const locations = pgTable(
  'locations',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    code: text().notNull(),
    type: text().$type<'store' | 'warehouse'>().notNull().default('store'),
    address: text(),
    isDefault: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.code),
    uniqueIndex('locations_one_default').on(t.organizationId).where(sql`is_default`),
  ],
);

export const organizationMembers = pgTable(
  'organization_members',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: text()
      .notNull()
      .references(() => user.id),
    status: text().$type<'active' | 'inactive'>().notNull().default('active'),
    isOwner: boolean().notNull().default(false),
    mustChangePassword: boolean().notNull().default(false),
    preferences: jsonb().$type<{ colorMode?: 'light' | 'dark' | 'system'; density?: 'compact' | 'comfortable' }>(),
    lastActiveAt: tstz(),
    deactivatedAt: tstz(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.userId), index().on(t.userId)],
);

/** Gap-free, per-organization document numbering (SAL-000001 …). Rows are locked FOR UPDATE. */
export const documentSequences = pgTable(
  'document_sequences',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    docType: text().notNull(),
    prefix: text().notNull(),
    nextValue: bigint({ mode: 'number' }).notNull().default(1),
    padding: integer().notNull().default(6),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.docType] })],
);

export const idempotencyKeys = pgTable(
  'idempotency_keys',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    scope: text().notNull(),
    key: text().notNull(),
    requestHash: text().notNull(),
    statusCode: integer(),
    response: jsonb(),
    createdAt: createdAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.scope, t.key] })],
);

export const notifications = pgTable(
  'notifications',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** null = visible to every member with the relevant permission. */
    userId: text().references(() => user.id),
    type: text().notNull(),
    title: text().notNull(),
    body: text(),
    data: jsonb(),
    readAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.createdAt)],
);

/** Append-only audit trail (UPDATE/DELETE are blocked by a trigger). */
export const auditLogs = pgTable(
  'audit_logs',
  {
    id: pk(),
    organizationId: uuid().references(() => organizations.id, { onDelete: 'cascade' }),
    actorUserId: text().references(() => user.id),
    action: text().notNull(),
    entityType: text().notNull(),
    entityId: text(),
    summary: text().notNull(),
    changes: jsonb(),
    ipAddress: text(),
    userAgent: text(),
    requestId: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.createdAt), index().on(t.organizationId, t.entityType, t.entityId)],
);

/** Private files (R2 object keys) attached to business documents. */
export const attachments = pgTable(
  'attachments',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    entityType: text().notNull(),
    entityId: uuid().notNull(),
    fileName: text().notNull(),
    contentType: text().notNull(),
    sizeBytes: integer().notNull(),
    storageKey: text().notNull(),
    uploadedBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.entityType, t.entityId)],
);
