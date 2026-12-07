import { z } from 'zod';
import { paginationQuery, positiveMoney, requiredText } from './common';
import { customerSchema } from './finance';

/** Customers list (CRM): search by name, phone or code; optional tag. */
export const customerListQuery = paginationQuery.extend({
  tag: z.string().trim().max(40).optional(),
  sort: z.enum(['name', 'recent', 'spent']).default('name'),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
});

/** Quick add at the till: a name, usually a phone number. */
export const quickCustomerSchema = customerSchema.pick({ name: true, phone: true });

/** CSV import (all or nothing, like products): `dryRun` checks the file and reports errors by line. */
export const customerImportSchema = z.object({
  csv: z.string().min(1).max(2_000_000),
  dryRun: z.boolean().default(false),
});

export const loyaltySettingsSchema = z.object({
  enabled: z.boolean(),
  /** Spending that earns one point, in the base currency. */
  spendPerPoint: positiveMoney,
  /** Discount one point gives when redeemed, in the base currency. */
  pointValue: positiveMoney,
  minRedeemPoints: z.coerce.number().int().min(0).max(1_000_000).default(0),
});

export const loyaltyAdjustmentSchema = z.object({
  points: z.coerce.number().int().refine((v) => v !== 0, 'Must not be zero').refine((v) => Math.abs(v) <= 1_000_000, 'Too many points'),
  reason: requiredText(300),
});
