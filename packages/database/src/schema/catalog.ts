import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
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
    /** Shown at the till. Ingredients and supplies (milk, cups) are stocked but not sold. */
    forSale: boolean().notNull().default(true),
    /** Products the system keeps for itself (e.g. 'service_charge'): hidden from lists, sold only as such. */
    systemKey: text(),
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
    uniqueIndex('products_unique_system_key').on(t.organizationId, t.systemKey).where(sql`${t.systemKey} IS NOT NULL`),
    uniqueIndex('products_unique_barcode').on(t.organizationId, t.barcode).where(sql`${t.barcode} IS NOT NULL`),
    index().on(t.organizationId, t.categoryId),
    index().on(t.organizationId, t.parentId),
    index('products_search').using('gin', sql`to_tsvector('simple', ${t.name} || ' ' || ${t.sku} || ' ' || coalesce(${t.barcode}, ''))`),
  ],
);

/**
 * Item options (Advanced POS): a group of choices offered at the till, e.g. "Size" (choose exactly 1) or
 * "Toppings" (choose up to 3). Reused across products; each option can change the price.
 */
export const optionGroups = pgTable(
  'option_groups',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    minSelect: integer().notNull().default(0),
    maxSelect: integer().notNull().default(1),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('option_groups_unique_name').on(t.organizationId, sql`lower(${t.name})`), check('option_groups_select_range', sql`${t.minSelect} >= 0 AND ${t.maxSelect} >= 1 AND ${t.minSelect} <= ${t.maxSelect}`)],
);

export const options = pgTable(
  'options',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    groupId: uuid()
      .notNull()
      .references(() => optionGroups.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    /** Added to the item's price (may be negative), in the business currency. */
    priceDelta: money().notNull().default('0'),
    isDefault: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    sortOrder: integer().notNull().default(0),
    /** When chosen, the item is taxed with this code instead of its own (e.g. "Take away"). */
    taxCodeId: uuid().references(() => taxCodes.id),
  },
  (t) => [index().on(t.groupId)],
);

/** Which option groups a product offers, in order. */
export const productOptionGroups = pgTable(
  'product_option_groups',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    groupId: uuid()
      .notNull()
      .references(() => optionGroups.id, { onDelete: 'cascade' }),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.productId, t.groupId] }), index().on(t.groupId)],
);


/**
 * Recipes (Pro): what one unit of a product made to order uses, e.g. a latte = 18 g coffee + 0.2 L milk.
 * Selling the product takes these ingredients off the stock of the store that sold it.
 */
export const recipeLines = pgTable(
  'recipe_lines',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    ingredientId: uuid()
      .notNull()
      .references(() => products.id),
    /** Per unit of the product, in the ingredient's unit. */
    quantity: quantity().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.productId, t.ingredientId] }), index().on(t.organizationId, t.ingredientId), check('recipe_lines_quantity_positive', sql`${t.quantity} > 0`)],
);

/**
 * Ingredients an item option adds to (or, when negative, takes from) the recipe, per unit of the item:
 * "Large" = +0.1 L milk, "Extra pearls" = +30 g pearls, "Oat milk" = -0.2 L milk and +0.2 L oat milk.
 */
export const optionIngredients = pgTable(
  'option_ingredients',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    optionId: uuid()
      .notNull()
      .references(() => options.id, { onDelete: 'cascade' }),
    ingredientId: uuid()
      .notNull()
      .references(() => products.id),
    quantity: quantity().notNull(),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.optionId, t.ingredientId] }), index().on(t.organizationId, t.ingredientId), check('option_ingredients_quantity_nonzero', sql`${t.quantity} <> 0`)],
);
