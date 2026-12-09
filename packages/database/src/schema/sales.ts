import { type AnyPgColumn, bigserial, date, index, integer, jsonb, pgTable, text, uniqueIndex, uuid, boolean } from 'drizzle-orm/pg-core';
import { sql } from 'drizzle-orm';
import { createdAt, fxRate, money, percent, pk, quantity, tstz, updatedAt } from './_helpers';
import { user } from './identity';
import { locations, organizations } from './tenancy';
import { categories, options, products } from './catalog';
import { taxCodes } from './tax';
import { cashSessions, customers } from './finance';

export const sales = pgTable(
  'sales',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    saleNo: text().notNull(),
    status: text().$type<'completed' | 'voided'>().notNull().default('completed'),
    currency: text().notNull(),
    subtotal: money().notNull(),
    discountTotal: money().notNull().default('0'),
    taxTotal: money().notNull().default('0'),
    total: money().notNull(),
    amountPaid: money().notNull(),
    changeDue: money().notNull().default('0'),
    /** The other cash currency and its rate at the time of sale (units of sale currency per 1 unit), for receipts. */
    secondCurrency: text(),
    secondRate: fxRate(),
    /** Change due less the cash actually handed back (cash rounding, e.g. to 100 ៛); positive = kept by the business. */
    changeRounding: money().notNull().default('0'),
    /** Unpaid amount on credit sales (Finance: receivables). */
    balanceDue: money().notNull().default('0'),
    refundedTotal: money().notNull().default('0'),
    pricesIncludeTax: boolean().notNull().default(false),
    customerId: uuid().references(() => customers.id),
    customerName: text(),
    /** Loyalty (CRM): points earned on this sale, points used on it and the discount they gave. */
    loyaltyPointsEarned: integer().notNull().default(0),
    loyaltyPointsRedeemed: integer().notNull().default(0),
    loyaltyDiscount: money().notNull().default('0'),
    /** Tip the customer added on top of the total (owed to staff, not revenue). Paid with the sale's payments. */
    tipAmount: money().notNull().default('0'),
    note: text(),
    cashierId: text()
      .notNull()
      .references(() => user.id),
    cashSessionId: uuid().references(() => cashSessions.id),
    businessDate: date().notNull(),
    completedAt: tstz().notNull().defaultNow(),
    voidedAt: tstz(),
    voidedBy: text().references(() => user.id),
    voidReason: text(),
    idempotencyKey: text(),
    /**
     * Offline selling (Advanced POS): made on a till without internet and sent later. `completedAt` and
     * `businessDate` are when it was sold; `syncedAt` when it arrived. `offlineFlags` lists what a manager
     * should check (stock_below_zero, price_changed, total_differs, register_closed); `offlineChargedTotal`
     * is the total the till showed the customer.
     */
    soldOffline: boolean().notNull().default(false),
    offlineRef: text(),
    syncedAt: tstz(),
    offlineChargedTotal: money(),
    offlineFlags: text().array().notNull().default(sql`'{}'::text[]`),
    offlineReviewedAt: tstz(),
    offlineReviewedBy: text().references(() => user.id),
    offlineReviewNote: text(),
    /** Tables and open bills (Advanced POS): the bill this sale paid, whole or in part. */
    openOrderId: uuid().references((): AnyPgColumn => openOrders.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.saleNo),
    index().on(t.openOrderId),
    index('sales_offline_review').on(t.organizationId).where(sql`cardinality(${t.offlineFlags}) > 0 AND ${t.offlineReviewedAt} IS NULL`),
    uniqueIndex('sales_idempotency').on(t.organizationId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
    index().on(t.organizationId, t.businessDate),
    index().on(t.organizationId, t.cashierId, t.businessDate),
    index().on(t.organizationId, t.customerId, t.completedAt),
  ],
);

export const saleLines = pgTable(
  'sale_lines',
  {
    id: pk(),
    saleId: uuid()
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    /** 'service_charge': the bill's service charge, priced as a percentage of the items. */
    kind: text().$type<'item' | 'service_charge'>().notNull().default('item'),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    productName: text().notNull(),
    sku: text().notNull(),
    quantity: quantity().notNull(),
    unitPrice: money().notNull(),
    /** Line discount + allocated order discount. */
    discountAmount: money().notNull().default('0'),
    taxCodeId: uuid().references(() => taxCodes.id),
    taxRate: percent().notNull().default('0'),
    taxAmount: money().notNull().default('0'),
    /** Revenue excluding tax, after discounts. */
    netAmount: money().notNull(),
    lineTotal: money().notNull(),
    /** Cost of goods sold at sale time (moving average), base currency. Finance-visible only. */
    costTotal: money().notNull().default('0'),
    refundedQuantity: quantity().notNull().default('0'),
    /** Automatic promotion applied to this line (its discount is included in discountAmount). */
    promotionId: uuid().references(() => promotions.id),
    promotionDiscount: money().notNull().default('0'),
    /** Units sold at the promotion price — counted against its limits, returned on void. */
    promotionQuantity: quantity().notNull().default('0'),
    /** Price as listed on the product when it is in another currency (e.g. $2.50); unitPrice is that converted to the sale currency. */
    priceCurrency: text(),
    originalUnitPrice: money(),
    /** Item options (Advanced POS): the chosen options' price changes per unit, included in unitPrice. */
    optionsTotal: money().notNull().default('0'),
    /** The customer's request for this item ("less ice"), printed on the receipt. */
    note: text(),
  },
  (t) => [index().on(t.saleId), index().on(t.organizationId, t.productId), index().on(t.promotionId)],
);

/** The options chosen on a sale line, copied as sold so later edits never change past sales. */
export const saleLineOptions = pgTable(
  'sale_line_options',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    saleLineId: uuid()
      .notNull()
      .references(() => saleLines.id, { onDelete: 'cascade' }),
    optionId: uuid().references(() => options.id, { onDelete: 'set null' }),
    groupName: text().notNull(),
    optionName: text().notNull(),
    /** Per unit, in the sale currency. */
    priceDelta: money().notNull().default('0'),
    sortOrder: integer().notNull().default(0),
  },
  (t) => [index().on(t.saleLineId), index().on(t.organizationId, t.optionId)],
);

/**
 * Ingredients a sale line used (recipes and option ingredients), with their cost at the time. Voids and
 * restocked refunds put back the same ingredients at the same cost.
 */
export const saleLineIngredients = pgTable(
  'sale_line_ingredients',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    saleLineId: uuid()
      .notNull()
      .references(() => saleLines.id, { onDelete: 'cascade' }),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    /** For the whole line. */
    quantity: quantity().notNull(),
    /** Base currency; 0 when the ingredient's stock is not tracked. */
    costTotal: money().notNull().default('0'),
  },
  (t) => [index().on(t.saleLineId), index().on(t.organizationId, t.productId)],
);

/**
 * Automatic discounts: "10% off these products from Dec 1 to Dec 31, first 100 units, max 2 per sale".
 * Applied at the POS before any manual discount (both stack). Dates are business days, inclusive.
 */
export const promotions = pgTable(
  'promotions',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    /** percent: discountValue is a percentage of the unit price; amount: off each unit, in base currency. */
    discountType: text().$type<'percent' | 'amount'>().notNull(),
    discountValue: money().notNull(),
    /** all: every product; otherwise the products / categories / options in promotion_targets (options: off the options' price). */
    appliesTo: text().$type<'all' | 'products' | 'categories' | 'options'>().notNull().default('products'),
    startsOn: date(),
    endsOn: date(),
    /** Total discounted units across all sales; NULL = unlimited. */
    maxTotalUnits: quantity(),
    /** Discounted units in one sale; NULL = unlimited. Extra units sell at the normal price. */
    maxUnitsPerSale: quantity(),
    unitsUsed: quantity().notNull().default('0'),
    status: text().$type<'active' | 'paused' | 'archived'>().notNull().default('active'),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.organizationId, t.status)],
);

export const promotionTargets = pgTable(
  'promotion_targets',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    promotionId: uuid()
      .notNull()
      .references(() => promotions.id, { onDelete: 'cascade' }),
    productId: uuid().references(() => products.id),
    categoryId: uuid().references(() => categories.id),
    /** A removed option leaves the promotion. */
    optionId: uuid().references(() => options.id, { onDelete: 'cascade' }),
  },
  (t) => [index().on(t.promotionId), index().on(t.organizationId, t.productId), index().on(t.organizationId, t.categoryId), index().on(t.optionId)],
);

export const salePayments = pgTable(
  'sale_payments',
  {
    id: pk(),
    saleId: uuid()
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    method: text().$type<'cash' | 'card' | 'bank_transfer' | 'qr' | 'credit' | 'other'>().notNull(),
    currency: text().notNull(),
    /** Amount tendered in `currency`. */
    amount: money().notNull(),
    exchangeRate: fxRate().notNull().default('1'),
    /** Amount applied to the sale, in sale currency (after change). */
    amountApplied: money().notNull(),
    reference: text(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.saleId)],
);

/** Change handed back at the till, per currency (e.g. $7 + 1,300 ៛). */
export const saleChange = pgTable(
  'sale_change',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    saleId: uuid()
      .notNull()
      .references(() => sales.id, { onDelete: 'cascade' }),
    currency: text().notNull(),
    /** Amount handed back in `currency`. */
    amount: money().notNull(),
    /** Units of sale currency per 1 unit of `currency`. */
    exchangeRate: fxRate().notNull().default('1'),
    /** The same amount in sale currency. */
    amountBase: money().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.saleId)],
);

export const saleRefunds = pgTable(
  'sale_refunds',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    saleId: uuid()
      .notNull()
      .references(() => sales.id),
    refundNo: text().notNull(),
    reason: text().notNull(),
    restock: boolean().notNull(),
    method: text().notNull(),
    subtotal: money().notNull(),
    taxTotal: money().notNull().default('0'),
    total: money().notNull(),
    /** Part of `total` applied against the sale's open balance due (credit note, Cr AR). The rest is paid out by `method`. */
    receivableCredit: money().notNull().default('0'),
    costTotal: money().notNull().default('0'),
    cashSessionId: uuid().references(() => cashSessions.id),
    businessDate: date().notNull(),
    /** The till's key for this refund: sending it again (after a lost answer, or from offline) returns this refund. */
    idempotencyKey: text(),
    /** Done on a till while offline: when it happened (createdAt is when it arrived). */
    refundedOfflineAt: tstz(),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.refundNo), index().on(t.saleId), index().on(t.organizationId, t.businessDate),
    uniqueIndex('sale_refunds_idempotency').on(t.organizationId, t.idempotencyKey).where(sql`${t.idempotencyKey} IS NOT NULL`),
  ],
);

export const saleRefundLines = pgTable(
  'sale_refund_lines',
  {
    id: pk(),
    refundId: uuid()
      .notNull()
      .references(() => saleRefunds.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    saleLineId: uuid()
      .notNull()
      .references(() => saleLines.id),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    quantity: quantity().notNull(),
    netAmount: money().notNull(),
    taxAmount: money().notNull().default('0'),
    amount: money().notNull(),
    costTotal: money().notNull().default('0'),
  },
  (t) => [index().on(t.refundId)],
);

/**
 * Offline sales the server could not record (closed accounting period, too old, a product removed). The
 * till hands them over so nothing stays stuck on a device; a manager deals with each by hand and closes it.
 */
export const offlineSaleIssues = pgTable(
  'offline_sale_issues',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    idempotencyKey: text().notNull(),
    offlineRef: text().notNull(),
    cashierId: text()
      .notNull()
      .references(() => user.id),
    soldAt: tstz().notNull(),
    chargedTotal: money().notNull(),
    reason: text().notNull(),
    /** The sale as the till sent it (lines, payments, customer), for the manager to re-enter by hand. */
    payload: jsonb().notNull(),
    resolvedAt: tstz(),
    resolvedBy: text().references(() => user.id),
    resolutionNote: text(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.idempotencyKey), index().on(t.organizationId, t.resolvedAt)],
);

/**
 * Tables and open bills (Advanced POS): a café's or restaurant's tables, grouped by area ("Inside",
 * "Terrace") and kept per store. A table holds at most one open bill.
 */
export const diningTables = pgTable(
  'dining_tables',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    name: text().notNull(),
    area: text().notNull().default(''),
    sortOrder: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    /** Floor plan: top-left cell on the area's grid (null = not placed yet), size in cells and shape. */
    posX: integer(),
    posY: integer(),
    width: integer().notNull().default(2),
    height: integer().notNull().default(2),
    shape: text().$type<'square' | 'round'>().notNull().default('square'),
    seats: integer(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('dining_tables_unique_name').on(t.organizationId, t.locationId, sql`lower(${t.name})`)],
);

/**
 * An open bill: items ordered so far for a table or a named customer ("Dara", "Grab #1823"), shared by every
 * device of the store until it is paid (it becomes one or more sales) or cancelled. It holds no stock and
 * touches no accounts. `version` goes up on every change, so a device saving an older copy is refused.
 */
export const openOrders = pgTable(
  'open_orders',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    tableId: uuid().references(() => diningTables.id, { onDelete: 'set null' }),
    /** The table's name when the bill was opened or moved (kept if the table is renamed or deleted). */
    tableName: text(),
    name: text(),
    status: text().$type<'open' | 'paid' | 'cancelled' | 'merged'>().notNull().default('open'),
    /** Set when the bill was merged into another one (its items moved there). */
    mergedIntoId: uuid().references((): AnyPgColumn => openOrders.id),
    version: integer().notNull().default(1),
    /** What the items came to when last saved (prices are set again when paid). */
    total: money().notNull().default('0'),
    itemCount: quantity().notNull().default('0'),
    openedBy: text()
      .notNull()
      .references(() => user.id),
    updatedBy: text().references(() => user.id),
    closedAt: tstz(),
    cancelledBy: text().references(() => user.id),
    cancelReason: text(),
    /**
     * Kitchen tickets (Advanced POS hardware): per item (product, options, note) how many were sent to the
     * kitchen and not yet paid. Sending prints the difference with the bill's items.
     */
    kitchenSent: jsonb().$type<Record<string, string>>().notNull().default({}),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex('open_orders_one_per_table').on(t.tableId).where(sql`${t.status} = 'open'`),
    index().on(t.organizationId, t.locationId, t.status),
    index().on(t.organizationId, t.status, t.closedAt),
  ],
);

/** An item on an open bill: as on a cart line, priced only when the bill is paid. */
export const openOrderLines = pgTable(
  'open_order_lines',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    orderId: uuid()
      .notNull()
      .references(() => openOrders.id, { onDelete: 'cascade' }),
    sortOrder: integer().notNull(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    quantity: quantity().notNull(),
    /** Item options chosen (Advanced POS); checked again when paid. */
    optionIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    note: text(),
    discountAmount: money().notNull().default('0'),
    discountPercent: percent(),
    addedBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.orderId, t.sortOrder)],
);


/** A kitchen or bar station (Advanced POS hardware): the product categories it makes. */
export const kitchenStations = pgTable(
  'kitchen_stations',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    categoryIds: uuid().array().notNull().default(sql`'{}'::uuid[]`),
    sortOrder: integer().notNull().default(0),
    /** Shows its tickets on a kitchen screen (bumped when done) instead of printing them. */
    display: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex('kitchen_stations_unique_name').on(t.organizationId, sql`lower(${t.name})`)],
);

/** A ticket item as printed: what was ordered (or taken off, on a void ticket). */
export interface KitchenTicketItem { key: string; productId: string; name: string; options: string[]; note: string | null; quantity: string }

/**
 * A ticket for a station: items of a bill (or of a counter sale) to make, or to stop making (`void`).
 * Tickets wait until a device with the station's printer collects and prints them.
 */
export const kitchenTickets = pgTable(
  'kitchen_tickets',
  {
    id: pk(),
    /** Order of creation (tickets made together share a timestamp). */
    seq: bigserial({ mode: 'number' }).notNull(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    stationId: uuid().references(() => kitchenStations.id, { onDelete: 'set null' }),
    stationName: text().notNull(),
    openOrderId: uuid().references(() => openOrders.id),
    saleId: uuid().references(() => sales.id),
    /** "Table 5", "Dara", "SAL-000123". */
    label: text().notNull(),
    kind: text().$type<'order' | 'void'>().notNull().default('order'),
    items: jsonb().$type<KitchenTicketItem[]>().notNull(),
    /** pending → printed (a printer collected it) or bumped (done on a kitchen screen). */
    status: text().$type<'pending' | 'printed' | 'bumped'>().notNull().default('pending'),
    printedAt: tstz(),
    printedBy: text().references(() => user.id),
    bumpedAt: tstz(),
    bumpedBy: text().references(() => user.id),
    createdBy: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.organizationId, t.status, t.stationId),
    index().on(t.organizationId, t.createdAt),
    index().on(t.openOrderId),
  ],
);
