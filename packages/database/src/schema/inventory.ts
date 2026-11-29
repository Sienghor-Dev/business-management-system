import { index, pgTable, primaryKey, text, uuid, integer } from 'drizzle-orm/pg-core';
import { createdAt, money, pk, quantity, tstz, unitCost, updatedAt } from './_helpers';
import { user } from './identity';
import { locations, organizations } from './tenancy';
import { categories, products } from './catalog';

/**
 * Current stock per product & location. This is a projection of
 * inventory_movements, maintained in the same transaction as each movement and
 * locked FOR UPDATE to serialize concurrent stock changes.
 */
export const inventoryBalances = pgTable(
  'inventory_balances',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    quantity: quantity().notNull().default('0'),
    /** Moving weighted-average unit cost (base currency) for this location. */
    averageCost: unitCost().notNull().default('0'),
    totalValue: money().notNull().default('0'),
    version: integer().notNull().default(0),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.productId, t.locationId] }), index().on(t.organizationId, t.locationId)],
);

export type MovementTypeDb =
  | 'opening' | 'receipt' | 'issue' | 'adjustment_in' | 'adjustment_out' | 'count_adjustment' | 'damage' | 'loss'
  | 'sale' | 'sale_void' | 'sale_return' | 'transfer_in' | 'transfer_out' | 'purchase_receipt' | 'purchase_return' | 'revaluation';

/** Immutable stock ledger — the source of truth for inventory. */
export const inventoryMovements = pgTable(
  'inventory_movements',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    movementType: text().$type<MovementTypeDb>().notNull(),
    /** Signed: positive increases stock, negative decreases. */
    quantity: quantity().notNull(),
    unitCost: unitCost().notNull().default('0'),
    /** Signed value change in base currency. */
    totalCost: money().notNull().default('0'),
    quantityAfter: quantity().notNull(),
    valueAfter: money().notNull().default('0'),
    reason: text().notNull(),
    referenceType: text().notNull(),
    referenceId: uuid(),
    referenceNo: text(),
    createdBy: text().references(() => user.id),
    occurredAt: tstz().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.organizationId, t.productId, t.occurredAt),
    index().on(t.organizationId, t.occurredAt),
    index().on(t.organizationId, t.referenceType, t.referenceId),
  ],
);

/** Header for manual stock operations (receive, issue, adjust, damage, loss, opening). */
export const stockOperations = pgTable(
  'stock_operations',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    operationNo: text().notNull(),
    operationType: text().$type<'opening' | 'receipt' | 'issue' | 'adjustment' | 'damage' | 'loss'>().notNull(),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    reason: text().notNull(),
    reference: text(),
    createdBy: text().references(() => user.id),
    occurredAt: tstz().notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.createdAt)],
);

export const stockCounts = pgTable(
  'stock_counts',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    countNo: text().notNull(),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    categoryId: uuid().references(() => categories.id),
    status: text().$type<'in_progress' | 'completed' | 'cancelled'>().notNull().default('in_progress'),
    notes: text(),
    createdBy: text().references(() => user.id),
    completedBy: text().references(() => user.id),
    startedAt: tstz().notNull().defaultNow(),
    completedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.status)],
);

export const stockCountLines = pgTable(
  'stock_count_lines',
  {
    id: pk(),
    countId: uuid()
      .notNull()
      .references(() => stockCounts.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    /** System quantity when the count started (informational snapshot). */
    expectedQuantity: quantity().notNull(),
    countedQuantity: quantity(),
    /** System quantity at completion; the posted adjustment is counted - systemQuantityAtCompletion. */
    systemQuantityAtCompletion: quantity(),
    adjustmentQuantity: quantity(),
    note: text(),
    countedBy: text().references(() => user.id),
    countedAt: tstz(),
  },
  (t) => [index().on(t.countId), index().on(t.organizationId, t.productId)],
);

export const stockTransfers = pgTable(
  'stock_transfers',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    transferNo: text().notNull(),
    fromLocationId: uuid()
      .notNull()
      .references(() => locations.id),
    toLocationId: uuid()
      .notNull()
      .references(() => locations.id),
    status: text().$type<'completed' | 'cancelled'>().notNull().default('completed'),
    note: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.createdAt)],
);

export const stockTransferLines = pgTable('stock_transfer_lines', {
  id: pk(),
  transferId: uuid()
    .notNull()
    .references(() => stockTransfers.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  productId: uuid()
    .notNull()
    .references(() => products.id),
  quantity: quantity().notNull(),
  unitCost: unitCost().notNull().default('0'),
});
