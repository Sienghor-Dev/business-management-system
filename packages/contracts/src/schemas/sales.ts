import { z } from 'zod';
import { currencyCode, isoDate, nonNegativeMoney, optionalText, paginationQuery, positiveQuantity, rateString, requiredText, uuid } from './common';

export const paymentMethods = ['cash', 'card', 'bank_transfer', 'qr', 'credit', 'other'] as const;
export type PaymentMethod = (typeof paymentMethods)[number];

export const saleLineInput = z.object({
  productId: uuid,
  quantity: positiveQuantity,
  /** Optional price override requires sales.discount; defaults to the product's selling price. */
  unitPrice: nonNegativeMoney.optional(),
  discountAmount: nonNegativeMoney.default('0'),
});

export const completeSaleSchema = z.object({
  locationId: uuid.optional(),
  lines: z.array(saleLineInput).min(1).max(300),
  orderDiscount: nonNegativeMoney.default('0'),
  customerId: uuid.optional().nullable(),
  customerName: optionalText(160),
  note: optionalText(500),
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

export const quoteSaleSchema = completeSaleSchema.omit({ payments: true }).extend({ payments: completeSaleSchema.shape.payments.optional() });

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
});
