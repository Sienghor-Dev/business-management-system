import { z } from 'zod';
import { currencyCode, isoDate, nonNegativeMoney, nonNegativeQuantity, optionalText, paginationQuery, positiveQuantity, quantityString, requiredText, uuid, patchSchema } from './common';

export const unitSchema = z.object({
  code: requiredText(16),
  name: requiredText(60),
  allowFraction: z.boolean().default(false),
});

export const categorySchema = z.object({
  name: requiredText(120),
  parentId: uuid.optional().nullable(),
  description: optionalText(500),
  active: z.boolean().default(true),
});

const productBase = z.object({
  name: requiredText(200),
  sku: z.string().trim().min(1, 'Required').max(64).regex(/^[A-Za-z0-9._\-/]+$/, 'Letters, numbers and . _ - / only'),
  barcode: optionalText(64),
  description: optionalText(2000),
  categoryId: uuid.optional().nullable(),
  unitId: uuid.optional().nullable(),
  productType: z.enum(['stock', 'service']).default('stock'),
  sellingPrice: nonNegativeMoney,
  currency: currencyCode.optional(),
  trackInventory: z.boolean().default(true),
  /** Off for ingredients and supplies: stocked, but not offered at the till. */
  forSale: z.boolean().default(true),
  minStock: nonNegativeQuantity.default('0'),
  taxCodeId: uuid.optional().nullable(),
  parentId: uuid.optional().nullable(),
  variantAttributes: z.record(z.string().max(40), z.string().max(80)).optional().nullable(),
});
export const createProductSchema = productBase.extend({
  initialStock: nonNegativeQuantity.optional(),
  initialStockLocationId: uuid.optional(),
  /** What one unit of the initial stock cost, in base currency (requires inventory costing). Without it the stock has no value. */
  initialUnitCost: nonNegativeMoney.optional(),
});
export const updateProductSchema = patchSchema(productBase);
export type CreateProductInput = z.infer<typeof createProductSchema>;

export const createVariantsSchema = z.object({
  variants: z
    .array(
      z.object({
        sku: productBase.shape.sku,
        barcode: optionalText(64),
        attributes: z.record(z.string().max(40), z.string().max(80)),
        sellingPrice: nonNegativeMoney.optional(),
      }),
    )
    .min(1)
    .max(100),
});

export const productListQuery = paginationQuery.extend({
  categoryId: uuid.optional(),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  stock: z.enum(['all', 'low', 'out']).default('all'),
  locationId: uuid.optional(),
  includeVariantParents: z.coerce.boolean().default(true),
  /** "true": only what the till sells; "false": only ingredients and supplies. */
  forSale: z.enum(['true', 'false']).optional(),
});

export const stockMovementTypes = [
  'opening', 'receipt', 'issue', 'adjustment_in', 'adjustment_out', 'count_adjustment', 'damage', 'loss',
  'sale', 'sale_void', 'sale_return', 'transfer_in', 'transfer_out', 'purchase_receipt', 'purchase_return', 'revaluation',
] as const;
export type StockMovementType = (typeof stockMovementTypes)[number];

export const stockOperationTypes = ['opening', 'receipt', 'issue', 'adjustment', 'damage', 'loss'] as const;
export const stockOperationSchema = z.object({
  type: z.enum(stockOperationTypes),
  locationId: uuid.optional(),
  reason: requiredText(300),
  reference: optionalText(80),
  occurredAt: z.iso.datetime().optional(),
  lines: z
    .array(
      z.object({
        productId: uuid,
        /** For `adjustment`, a signed delta. For all other types, a positive quantity. */
        quantity: quantityString,
        /** Unit cost in base currency (requires Finance: inventory costing). */
        unitCost: nonNegativeMoney.optional(),
        note: optionalText(300),
      }),
    )
    .min(1)
    .max(500),
});
export type StockOperationInput = z.infer<typeof stockOperationSchema>;

export const movementListQuery = paginationQuery.extend({
  productId: uuid.optional(),
  locationId: uuid.optional(),
  type: z.enum(stockMovementTypes).optional(),
  userId: z.string().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export const createStockCountSchema = z.object({
  locationId: uuid.optional(),
  categoryId: uuid.optional().nullable(),
  notes: optionalText(500),
});
export const recordCountSchema = z.object({
  lines: z.array(z.object({ productId: uuid, countedQuantity: nonNegativeQuantity, note: optionalText(300) })).min(1).max(1000),
});

export const transferSchema = z.object({
  fromLocationId: uuid,
  toLocationId: uuid,
  note: optionalText(500),
  lines: z.array(z.object({ productId: uuid, quantity: positiveQuantity })).min(1).max(500),
});

export const csvImportSchema = z.object({
  csv: z.string().min(1).max(2_000_000),
  dryRun: z.boolean().default(false),
  updateExisting: z.boolean().default(false),
});
