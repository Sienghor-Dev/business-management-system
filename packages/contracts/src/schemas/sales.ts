import { z } from 'zod';
import { currencyCode, isoDate, moneyString, nonNegativeMoney, optionalText, paginationQuery, positiveMoney, positiveQuantity, quantityString, rateString, requiredText, uuid } from './common';

/** A percentage from 0 to 100 as a decimal string, e.g. "12.5". */
const percentString = z.string().regex(/^\d{1,3}(\.\d{1,4})?$/, 'Use a percentage such as 10 or 12.5').refine((v) => Number(v) <= 100, { message: 'Cannot exceed 100%' });

export const paymentMethods = ['cash', 'card', 'bank_transfer', 'qr', 'credit', 'other'] as const;
export type PaymentMethod = (typeof paymentMethods)[number];

export const saleLineInput = z.object({
  productId: uuid,
  quantity: positiveQuantity,
  /** Optional price override requires sales.discount; defaults to the product's selling price. */
  unitPrice: nonNegativeMoney.optional(),
  discountAmount: nonNegativeMoney.default('0'),
  /** Manual discount as a percentage of the line after any promotion; use instead of discountAmount. */
  discountPercent: percentString.optional(),
  /** Item options chosen for this item (Advanced POS), e.g. Large + Pearls; they change the unit price. */
  options: z.array(uuid).max(30).default([]),
  /** The customer's request for this item ("less ice"), printed on the receipt (Advanced POS). */
  note: optionalText(200),
});

/**
 * Offline selling (Advanced POS): the till made this sale without internet and sends it now. The sale is
 * recorded at `soldAt`; `chargedTotal` is what the till charged, so a difference can be flagged.
 */
export const offlineSaleInfo = z.object({
  ref: z.string().regex(/^OFF-[A-Z0-9]{2,12}-\d{1,8}$/, 'Offline receipt number such as OFF-K3F9-12'),
  soldAt: z.iso.datetime({ offset: true }),
  chargedTotal: nonNegativeMoney,
  /** The cashier voided the sale on the device before it was sent: it is recorded, then voided at that time. */
  voided: z.object({ reason: requiredText(300), at: z.iso.datetime({ offset: true }) }).optional(),
});
export type OfflineSaleInfo = z.infer<typeof offlineSaleInfo>;

/**
 * Paying an open bill (Advanced POS): the sale's items come from the bill as saved at `version`, all of them
 * or only `lines` (each person pays for what they had). The request's own `lines` stay empty.
 */
export const payOpenOrderInput = z.object({
  id: uuid,
  version: z.coerce.number().int().min(1),
  lines: z.array(z.object({ lineId: uuid, quantity: positiveQuantity })).min(1).max(300).optional(),
});

export const completeSaleSchema = z.object({
  locationId: uuid.optional(),
  /** At least one item, unless the items come from an open bill (`openOrder`). */
  lines: z.array(saleLineInput).max(300),
  openOrder: payOpenOrderInput.optional(),
  orderDiscount: nonNegativeMoney.default('0'),
  /** Order discount as a percentage of the cart after line discounts; use instead of orderDiscount. */
  orderDiscountPercent: percentString.optional(),
  customerId: uuid.optional().nullable(),
  customerName: optionalText(160),
  /**
   * Offline only: a customer added on the device while offline, under the id the device gave them (`customerId`
   * is the same id). The server adds them when the sale arrives, or uses the customer who already has the phone.
   */
  newCustomer: z.object({ id: uuid, name: requiredText(160), phone: optionalText(40) }).optional(),
  /** Loyalty points the customer uses on this sale (CRM & Loyalty); needs `customerId`. */
  redeemPoints: z.coerce.number().int().min(0).max(100_000_000).default(0),
  note: optionalText(500),
  /**
   * Currency the change is handed back in: a currency code, or "split" for whole dollars plus the rest in
   * riel ($7 + 1,300 ៛). Defaults to riel when the business handles riel, otherwise the sale currency.
   */
  changeIn: z.union([currencyCode, z.literal('split')]).optional(),
  /**
   * Service charge (tables): leave out for the business's rule (on open bills, or on every sale); false takes
   * it off (needs the discount permission), true adds it where the rule would not.
   */
  serviceCharge: z.boolean().optional(),
  /** A tip on top of the total, in the sale currency; the payments cover total + tip. */
  tip: nonNegativeMoney.default('0'),
  offline: offlineSaleInfo.optional(),
  payments: z
    .array(
      z.object({
        method: z.enum(paymentMethods),
        amount: nonNegativeMoney,
        currency: currencyCode.optional(),
        exchangeRate: rateString.optional(),
        reference: optionalText(120),
      }),
    )
    .min(1)
    .max(10),
});
export type CompleteSaleInput = z.infer<typeof completeSaleSchema>;

export const quoteSaleSchema = completeSaleSchema.omit({ payments: true, offline: true, newCustomer: true }).extend({ payments: completeSaleSchema.shape.payments.optional() });

/** A manager has checked a flagged offline sale. */
export const offlineReviewSchema = z.object({ note: optionalText(500) });
/** A manager has dealt with a refused offline sale by hand (re-entered it, refunded the customer, …). */
export const offlineIssueResolveSchema = z.object({ note: requiredText(500) });

/** Automatic promotion: "10% off these products from Dec 1 to 31, first 100 units, max 2 per sale". */
export const promotionSchema = z
  .object({
    name: requiredText(120),
    description: optionalText(500),
    discountType: z.enum(['percent', 'amount']),
    discountValue: positiveMoney,
    appliesTo: z.enum(['all', 'products', 'categories', 'options']).default('products'),
    productIds: z.array(uuid).max(500).default([]),
    categoryIds: z.array(uuid).max(200).default([]),
    /** Item options (Pro): the discount comes off the price these options add ("free topping"). */
    optionIds: z.array(uuid).max(200).default([]),
    startsOn: isoDate.optional().nullable(),
    endsOn: isoDate.optional().nullable(),
    maxTotalUnits: positiveQuantity.optional().nullable(),
    maxUnitsPerSale: positiveQuantity.optional().nullable(),
    status: z.enum(['active', 'paused']).default('active'),
  })
  .superRefine((v, ctx) => {
    if (v.discountType === 'percent' && Number(v.discountValue) > 100) ctx.addIssue({ code: 'custom', path: ['discountValue'], message: 'A percentage cannot exceed 100' });
    if (v.startsOn && v.endsOn && v.endsOn < v.startsOn) ctx.addIssue({ code: 'custom', path: ['endsOn'], message: 'Ends before it starts' });
    if (v.appliesTo === 'products' && !v.productIds.length) ctx.addIssue({ code: 'custom', path: ['productIds'], message: 'Choose at least one product' });
    if (v.appliesTo === 'categories' && !v.categoryIds.length) ctx.addIssue({ code: 'custom', path: ['categoryIds'], message: 'Choose at least one category' });
    if (v.appliesTo === 'options' && !v.optionIds.length) ctx.addIssue({ code: 'custom', path: ['optionIds'], message: 'Choose at least one option' });
  });
export type PromotionInput = z.infer<typeof promotionSchema>;
export const promotionStatusSchema = z.object({ status: z.enum(['active', 'paused', 'archived']) });

/** A void or refund done on the till while offline, sent later: when it happened. */
const offlineReturnInfo = z.object({ at: z.iso.datetime({ offset: true }) });

export const voidSaleSchema = z.object({ reason: requiredText(300), offline: offlineReturnInfo.optional() });

export const refundSchema = z.object({
  reason: requiredText(300),
  restock: z.boolean().default(true),
  method: z.enum(paymentMethods).default('cash'),
  lines: z.array(z.object({ saleLineId: uuid, quantity: positiveQuantity })).min(1),
  offline: offlineReturnInfo.optional(),
});

export const saleListQuery = paginationQuery.extend({
  from: isoDate.optional(),
  to: isoDate.optional(),
  status: z.enum(['completed', 'voided', 'all']).default('all'),
  cashierId: z.string().optional(),
  locationId: uuid.optional(),
  /** Sales that include this product (or, for a product with variants, any of its variants). */
  productId: uuid.optional(),
  customerId: uuid.optional(),
});

/** Signed money: an option may make the item cheaper ("Small −1,000 ៛"). */
const signedMoney = moneyString;

/**
 * Item options (Advanced POS): a group of choices offered at the till, with how many the customer picks
 * ("Size": exactly 1; "Toppings": 0 to 3). Options listed in order; an `id` keeps an existing option.
 */
export const optionGroupSchema = z
  .object({
    name: requiredText(80),
    minSelect: z.coerce.number().int().min(0).max(20).default(0),
    maxSelect: z.coerce.number().int().min(1).max(20).default(1),
    active: z.boolean().default(true),
    options: z
      .array(
        z.object({
          id: uuid.optional(),
          name: requiredText(80),
          priceDelta: signedMoney.default('0'),
          isDefault: z.boolean().default(false),
          active: z.boolean().default(true),
          /** Tax the item with this code when the option is chosen (e.g. "Take away"); none = the item's own. */
          taxCodeId: uuid.nullable().optional(),
        }),
      )
      .min(1, 'Add at least one option')
      .max(40),
  })
  .superRefine((v, ctx) => {
    if (v.minSelect > v.maxSelect) ctx.addIssue({ code: 'custom', path: ['minSelect'], message: 'The minimum cannot be more than the maximum' });
    const active = v.options.filter((o) => o.active);
    if (v.minSelect > active.length) ctx.addIssue({ code: 'custom', path: ['minSelect'], message: `Only ${active.length} active option${active.length === 1 ? '' : 's'} to choose from` });
    if (active.filter((o) => o.isDefault).length > v.maxSelect) ctx.addIssue({ code: 'custom', path: ['options'], message: `At most ${v.maxSelect} default option${v.maxSelect === 1 ? '' : 's'}` });
    const names = new Set<string>();
    v.options.forEach((o, i) => {
      const k = o.name.trim().toLowerCase();
      if (names.has(k)) ctx.addIssue({ code: 'custom', path: ['options', i, 'name'], message: 'Two options have this name' });
      names.add(k);
    });
  });
export type OptionGroupInput = z.infer<typeof optionGroupSchema>;

/** The option groups a product offers, in this order (replaces the current list). */
export const productOptionGroupsSchema = z.object({ groupIds: z.array(uuid).max(20) });
/** Offer a group on every product in a category (and its sub-categories). */
export const attachOptionGroupSchema = z.object({ categoryId: uuid });

/** Recipes (Pro): the ingredients one unit of a product uses. An empty list removes the recipe. */
export const recipeSchema = z.object({
  lines: z
    .array(z.object({ ingredientId: uuid, quantity: positiveQuantity }))
    .max(50)
    .refine((l) => new Set(l.map((x) => x.ingredientId)).size === l.length, { message: 'Each ingredient can appear once' }),
});
/** Ingredients an option adds (positive) or takes away (negative), per unit of the item. */
export const optionIngredientsSchema = z.object({
  lines: z
    .array(z.object({ ingredientId: uuid, quantity: quantityString.refine((v) => Number(v) !== 0, { message: 'Cannot be zero' }) }))
    .max(20)
    .refine((l) => new Set(l.map((x) => x.ingredientId)).size === l.length, { message: 'Each ingredient can appear once' }),
});
export type RecipeInput = z.infer<typeof recipeSchema>;

/** A table at a store (Advanced POS: tables and open bills). */
export const diningTableSchema = z.object({
  locationId: uuid.optional(),
  name: requiredText(40),
  area: optionalText(60),
  sortOrder: z.coerce.number().int().min(0).max(10_000).optional(),
  active: z.boolean().default(true),
  shape: z.enum(['square', 'round']).optional(),
  seats: z.coerce.number().int().min(1).max(99).optional().nullable(),
});
/** Floor plan: where each table sits on its area's grid (posX/posY null takes it off the plan). */
export const FLOOR_COLUMNS = 24;
export const FLOOR_ROWS = 16;
export const diningTableLayoutSchema = z.object({
  tables: z
    .array(
      z.object({
        id: uuid,
        posX: z.number().int().min(0).max(FLOOR_COLUMNS - 1).nullable(),
        posY: z.number().int().min(0).max(FLOOR_ROWS - 1).nullable(),
        width: z.number().int().min(1).max(8).default(2),
        height: z.number().int().min(1).max(8).default(2),
        shape: z.enum(['square', 'round']).default('square'),
      }),
    )
    .max(500),
});
/** "Add tables 1 to 12 in Inside" (names get an optional prefix: "T1"…"T12"). */
export const diningTableBulkSchema = z
  .object({
    locationId: uuid.optional(),
    area: optionalText(60),
    prefix: z.string().trim().max(20).default(''),
    from: z.coerce.number().int().min(0).max(9999),
    to: z.coerce.number().int().min(0).max(9999),
  })
  .refine((v) => v.to >= v.from, { message: 'The last number must not be below the first', path: ['to'] })
  .refine((v) => v.to - v.from < 100, { message: 'Add at most 100 tables at once', path: ['to'] });

/** An item on an open bill: as a cart line, without a price (priced when paid). */
export const openOrderLineInput = saleLineInput.omit({ unitPrice: true });
export const openOrderCreateSchema = z
  .object({
    locationId: uuid.optional(),
    tableId: uuid.optional().nullable(),
    name: optionalText(60),
    lines: z.array(openOrderLineInput).max(300).default([]),
  })
  .refine((v) => !!v.tableId || !!v.name, { message: 'Choose a table or give the bill a name', path: ['name'] });
export const openOrderLinesSchema = z.object({ version: z.coerce.number().int().min(1), lines: z.array(openOrderLineInput).max(300) });
export const openOrderMoveSchema = z.object({ version: z.coerce.number().int().min(1), tableId: uuid.nullable(), name: optionalText(60) });
/** Move every item of this bill onto another open bill of the store (both at the versions the till shows). */
export const openOrderMergeSchema = z.object({ version: z.coerce.number().int().min(1), intoId: uuid, intoVersion: z.coerce.number().int().min(1) });
export const openOrderCancelSchema = z.object({ version: z.coerce.number().int().min(1), reason: optionalText(300) });
export const openOrderListQuery = z.object({ locationId: uuid.optional() });
export const cancelledOrderListQuery = paginationQuery.extend({ from: isoDate.optional(), to: isoDate.optional() });

// Printers and cash drawer (Advanced POS).
/** A kitchen or bar station: the product categories whose items print on its tickets. */
export const kitchenStationSchema = z.object({
  name: requiredText(40),
  categoryIds: z.array(uuid).max(200).default([]),
  sortOrder: z.coerce.number().int().min(0).max(10_000).optional(),
  /** Shown on a kitchen screen instead of printed. */
  display: z.boolean().default(false),
});
/** A kitchen screen: the stations it shows (comma-separated ids). */
export const kitchenDisplayQuery = z.object({
  stationIds: z.string().max(800).transform((s) => s.split(',').map((x) => x.trim()).filter(Boolean)).pipe(z.array(uuid).min(1).max(20)),
  locationId: uuid.optional(),
});
/** A device collects the waiting tickets of the stations it prints for. */
export const kitchenClaimSchema = z.object({ stationIds: z.array(uuid).min(1).max(20), locationId: uuid.optional() });
export const kitchenTicketListQuery = z.object({ date: isoDate.optional(), stationId: uuid.optional(), locationId: uuid.optional() });
/** Opening the drawer without a sale needs a reason (logged). */
export const drawerOpenSchema = z.object({ reason: requiredText(200) });
