import { sql } from 'drizzle-orm';
import { boolean, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { createdAt, money, pk, quantity, updatedAt } from './_helpers';
import { user } from './identity';
import { organizations } from './tenancy';
import { taxCodes } from './tax';

export const units = pgTable(
  'units',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    allowFraction: boolean().notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code)],
);

export const categories = pgTable(
  'categories',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    parentId: uuid().references((): AnyPgColumn => categories.id),
    name: text().notNull(),
    description: text(),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('categories_unique_name').on(
      t.organizationId,
      sql`coalesce(${t.parentId}, '00000000-0000-0000-0000-000000000000'::uuid)`,
      sql`lower(${t.name})`,
    ),
  ],
);

export const products = pgTable(
  'products',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Set when this product is a variant of a parent product. Parents are not stocked or sold. */
    parentId: uuid().references((): AnyPgColumn => products.id),
    hasVariants: boolean().notNull().default(false),
    variantAttributes: jsonb().$type<Record<string, string>>(),
    categoryId: uuid().references(() => categories.id),
    unitId: uuid().references(() => units.id),
    name: text().notNull(),
    sku: text().notNull(),
    barcode: text(),
    description: text(),
    productType: text().$type<'stock' | 'service'>().notNull().default('stock'),
    /** Basic selling price (Free package). Purchase cost lives in inventory valuation (Finance). */
    sellingPrice: money().notNull().default('0'),
    currency: text().notNull().default('KHR'),
    trackInventory: boolean().notNull().default(true),
    minStock: quantity().notNull().default('0'),
    /** Last purchase unit cost in base currency — informational only, never used for COGS. */
    lastPurchaseCost: money(),
    taxCodeId: uuid().references(() => taxCodes.id),
    status: text().$type<'active' | 'inactive'>().notNull().default('active'),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('products_unique_sku').on(t.organizationId, sql`lower(${t.sku})`),
    uniqueIndex('products_unique_barcode').on(t.organizationId, t.barcode).where(sql`${t.barcode} IS NOT NULL`),
    index().on(t.organizationId, t.categoryId),
    index().on(t.organizationId, t.parentId),
    index('products_search').using('gin', sql`to_tsvector('simple', ${t.name} || ' ' || ${t.sku} || ' ' || coalesce(${t.barcode}, ''))`),
  ],
);

