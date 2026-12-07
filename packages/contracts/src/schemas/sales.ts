import { z } from 'zod';
import { currencyCode, isoDate, nonNegativeMoney, optionalText, paginationQuery, positiveMoney, positiveQuantity, rateString, requiredText, uuid } from './common';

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
});

/**
 * Offline selling (Advanced POS): the till made this sale without internet and sends it now. The sale is
 * recorded at `soldAt`; `chargedTotal` is what the till charged, so a difference can be flagged.
 */
export const offlineSaleInfo = z.object({
  ref: z.string().regex(/^OFF-[A-Z0-9]{2,12}-\d{1,8}$/, 'Offline receipt number such as OFF-K3F9-12'),
  soldAt: z.iso.datetime({ offset: true }),
  chargedTotal: nonNegativeMoney,
});
export type OfflineSaleInfo = z.infer<typeof offlineSaleInfo>;

export const completeSaleSchema = z.object({
  locationId: uuid.optional(),
  lines: z.array(saleLineInput).min(1).max(300),
  orderDiscount: nonNegativeMoney.default('0'),
  /** Order discount as a percentage of the cart after line discounts; use instead of orderDiscount. */
  orderDiscountPercent: percentString.optional(),
  customerId: uuid.optional().nullable(),
  customerName: optionalText(160),
  /** Loyalty points the customer uses on this sale (CRM & Loyalty); needs `customerId`. */
  redeemPoints: z.coerce.number().int().min(0).max(100_000_000).default(0),
  note: optionalText(500),
  /**
   * Currency the change is handed back in: a currency code, or "split" for whole dollars plus the rest in
   * riel ($7 + 1,300 ៛). Defaults to riel when the business handles riel, otherwise the sale currency.
   */
  changeIn: z.union([currencyCode, z.literal('split')]).optional(),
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

export const quoteSaleSchema = completeSaleSchema.omit({ payments: true, offline: true }).extend({ payments: completeSaleSchema.shape.payments.optional() });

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
    appliesTo: z.enum(['all', 'products', 'categories']).default('products'),
    productIds: z.array(uuid).max(500).default([]),
    categoryIds: z.array(uuid).max(200).default([]),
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
  });
export type PromotionInput = z.infer<typeof promotionSchema>;
export const promotionStatusSchema = z.object({ status: z.enum(['active', 'paused', 'archived']) });

export const voidSaleSchema = z.object({ reason: requiredText(300) });

export const refundSchema = z.object({
  reason: requiredText(300),
  restock: z.boolean().default(true),
  method: z.enum(paymentMethods).default('cash'),
  lines: z.array(z.object({ saleLineId: uuid, quantity: positiveQuantity })).min(1),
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
