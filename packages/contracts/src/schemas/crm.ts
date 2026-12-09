import { z } from 'zod';
import { optionalText, paginationQuery, positiveMoney, requiredText, uuid } from './common';
import { customerSchema } from './finance';

/** Customers list (CRM): search by name, phone or code; optional tag. */
export const customerListQuery = paginationQuery.extend({
  tag: z.string().trim().max(40).optional(),
  /** Members of a customer group. */
  groupId: uuid.optional(),
  /** Telegram (Pro): customers who joined the business's bot, or not. */
  telegram: z.enum(['linked', 'not_linked']).optional(),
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

/** Customer groups (free with profiles): a name, and the customers in it. */
export const customerGroupSchema = z.object({ name: requiredText(60), description: optionalText(300) });
export const customerGroupMembersSchema = z.object({ customerIds: z.array(uuid).min(1).max(500) });
/** The groups a customer is in (replaces them all). */
export const customerGroupsOfSchema = z.object({ groupIds: z.array(uuid).max(50) });

/** Telegram (Pro): the business's bot token, from @BotFather ("123456789:AA…"). */
export const telegramConnectSchema = z.object({
  token: z.string().trim().regex(/^\d{5,15}:[A-Za-z0-9_-]{30,60}$/, 'This does not look like a bot token from @BotFather (numbers, a colon, then letters).'),
});
/** A message on Telegram to everyone who joined, a group, or one customer. */
export const customerMessageSchema = z.object({
  body: requiredText(4000),
  audience: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('all') }),
    z.object({ kind: z.literal('group'), groupId: uuid }),
    z.object({ kind: z.literal('customer'), customerId: uuid }),
  ]),
});
