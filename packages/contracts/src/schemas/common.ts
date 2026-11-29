import { z } from 'zod';
import { isIsoDate, isValidDecimalString, SUPPORTED_CURRENCY_CODES } from '@bms/shared';

/** Monetary amount as an exact decimal string (max 4 decimal places). */
export const moneyString = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => isValidDecimalString(v, 4), { message: 'Must be a decimal number with at most 4 decimal places' });

export const nonNegativeMoney = moneyString.refine((v) => !v.startsWith('-'), { message: 'Must not be negative' });
export const positiveMoney = nonNegativeMoney.refine((v) => Number(v) > 0, { message: 'Must be greater than zero' });

/** Quantity as an exact decimal string (max 6 decimal places). */
export const quantityString = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => isValidDecimalString(v, 6), { message: 'Must be a number with at most 6 decimal places' });
export const positiveQuantity = quantityString.refine((v) => !v.startsWith('-') && Number(v) > 0, {
  message: 'Must be greater than zero',
});
export const nonNegativeQuantity = quantityString.refine((v) => !v.startsWith('-'), { message: 'Must not be negative' });

export const rateString = z
  .union([z.string(), z.number()])
  .transform((v) => (typeof v === 'number' ? String(v) : v.trim()))
  .refine((v) => isValidDecimalString(v, 10) && !v.startsWith('-'), { message: 'Must be a positive decimal' });

export const isoDate = z.string().refine(isIsoDate, { message: 'Must be a date in YYYY-MM-DD format' });
export const currencyCode = z.enum(SUPPORTED_CURRENCY_CODES);
export const uuid = z.uuid();
export const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .nullable()
    .transform((v) => (v === '' ? null : v ?? null));
export const requiredText = (max = 200) => z.string().trim().min(1, 'Required').max(max);

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(25),
  search: z.string().trim().max(200).optional(),
  sort: z.string().max(50).optional(),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type PaginationQuery = z.infer<typeof paginationQuery>;

export const dateRangeQuery = z.object({
  from: isoDate.optional(),
  to: isoDate.optional(),
});

export interface PageMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}
export interface ApiSuccess<T> {
  data: T;
  meta?: PageMeta | Record<string, unknown>;
}
export interface ApiErrorBody {
  error: { code: string; message: string; details?: unknown; requestId?: string };
}
export type Paginated<T> = { data: T[]; meta: PageMeta };

/** Strip `.default()` / `.prefault()` wrappers (also inside optional/nullable). */
function withoutDefault(schema: z.ZodType): z.ZodType {
  if (schema instanceof z.ZodDefault || schema instanceof z.ZodPrefault) return withoutDefault(schema.unwrap() as z.ZodType);
  if (schema instanceof z.ZodOptional) return withoutDefault(schema.unwrap() as z.ZodType).optional();
  if (schema instanceof z.ZodNullable) return withoutDefault(schema.unwrap() as z.ZodType).nullable();
  return schema;
}

/**
 * Schema for a PATCH body: every field optional and NO defaults. (Zod's
 * `.partial()` keeps defaults, so omitted fields would silently be reset —
 * e.g. a phone-number edit resetting payment terms to 0.)
 */
export function patchSchema<T extends z.ZodRawShape>(schema: z.ZodObject<T>) {
  const shape = Object.fromEntries(Object.entries(schema.shape).map(([k, v]) => [k, withoutDefault(v as z.ZodType).optional()]));
  return z.object(shape) as unknown as ReturnType<z.ZodObject<T>['partial']>;
}
