import { z } from 'zod';
import { currencyCode, optionalText, rateString, requiredText, moneyString, uuid } from './common';

export const registerSchema = z.object({
  name: requiredText(120),
  email: z.email().max(254).transform((v) => v.toLowerCase()),
  password: z.string().min(10, 'Use at least 10 characters').max(128),
  businessName: requiredText(160),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: z.email().transform((v) => v.toLowerCase()),
  password: z.string().min(1).max(128),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1),
  newPassword: z.string().min(10, 'Use at least 10 characters').max(128),
});

/** A first password for someone who signs in with Google only. */
export const setPasswordSchema = changePasswordSchema.pick({ newPassword: true });

export const onboardingSchema = z.object({
  legalName: optionalText(200),
  taxId: optionalText(40),
  phone: optionalText(40),
  address: optionalText(500),
  baseCurrency: currencyCode.default('KHR'),
  timezone: z.string().min(1).max(64).default('Asia/Phnom_Penh'),
  locationName: requiredText(120).default('Main Store'),
  industry: optionalText(80),
});

/** Switch the base currency before trading; the rate converts existing prices and limits ("1 USD = 4100 KHR"). */
export const changeBaseCurrencySchema = z.object({
  currency: currencyCode,
  rate: z.object({ fromCurrency: currencyCode, toCurrency: currencyCode, rate: rateString }).optional(),
});

export const updateOrganizationSchema = z.object({
  name: requiredText(160).optional(),
  legalName: optionalText(200),
  taxId: optionalText(40),
  phone: optionalText(40),
  email: z.email().optional().nullable(),
  address: optionalText(500),
  timezone: z.string().min(1).max(64).optional(),
});

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Use a 6-digit hex color');
export const themeSchema = z.object({
  primary: hexColor.default('#4f46e5'),
  accent: hexColor.default('#0ea5e9'),
  neutral: z.enum(['slate', 'zinc', 'stone', 'gray']).default('slate'),
  radius: z.enum(['sharp', 'default', 'round']).default('default'),
  density: z.enum(['compact', 'comfortable']).default('comfortable'),
});
export type ThemeSettings = z.infer<typeof themeSchema>;

export const userPreferencesSchema = z.object({
  colorMode: z.enum(['light', 'dark', 'system']).default('system'),
  density: z.enum(['compact', 'comfortable']).optional(),
});

export const organizationSettingsSchema = z.object({
  allowNegativeStock: z.boolean().optional(),
  receiptHeader: optionalText(500),
  receiptFooter: optionalText(500),
  lowStockNotifications: z.boolean().optional(),
  /** Tables (Pro): service charge percentage (0 = none), where it applies, and whether the till offers tips. */
  serviceChargePercent: z.string().trim().regex(/^\d{1,2}(\.\d{1,3})?$/, 'Use a percentage such as 10 or 12.5').optional(),
  serviceChargeScope: z.enum(['bills', 'all']).optional(),
  tipsEnabled: z.boolean().optional(),
  /** Menu items the business turned off, by path (e.g. '/payroll'). */
  hiddenMenus: z.array(z.string().regex(/^\/[a-z0-9/-]*$/, 'Not a menu path').max(80)).max(100).optional(),
});

export const locationSchema = z.object({
  name: requiredText(120),
  code: requiredText(20),
  type: z.enum(['store', 'warehouse']).default('store'),
  address: optionalText(500),
  active: z.boolean().default(true),
});

// Users & roles
export const createUserSchema = z.object({
  name: requiredText(120),
  email: z.email().transform((v) => v.toLowerCase()),
  /** Omit to email an invitation link instead (requires email delivery). */
  temporaryPassword: z.string().min(10).max(128).optional(),
  roleIds: z.array(uuid).min(1, 'Assign at least one role'),
});
export const updateMemberSchema = z.object({
  name: requiredText(120).optional(),
  roleIds: z.array(uuid).min(1).optional(),
});
export const resetPasswordSchema = z.object({ temporaryPassword: z.string().min(10).max(128) });
export const roleSchema = z.object({
  name: requiredText(80),
  description: optionalText(300),
  permissions: z.array(z.string().min(1).max(64)),
});

// Platform administration
export const planSchema = z.object({
  code: z.string().regex(/^[a-z0-9_]+$/).max(40),
  name: requiredText(80),
  description: optionalText(500),
  isDefault: z.boolean().default(false),
  isPublic: z.boolean().default(true),
  isAddon: z.boolean().default(false),
  trialDays: z.number().int().min(0).max(365).default(0),
  graceDays: z.number().int().min(0).max(90).default(7),
  status: z.enum(['active', 'archived']).default('active'),
  sortOrder: z.number().int().default(0),
  features: z.array(z.string()).default([]),
  limits: z.record(z.string(), z.number().int().min(0).nullable()).default({}),
  prices: z
    .array(
      z.object({
        currency: currencyCode,
        amount: moneyString,
        interval: z.enum(['month', 'year']),
        intervalCount: z.number().int().min(1).max(36).default(1),
      }),
    )
    .default([]),
});
export type PlanInput = z.infer<typeof planSchema>;

export const subscriptionStatuses = ['free', 'trial', 'active', 'pending', 'past_due', 'grace_period', 'cancelled', 'expired'] as const;
export type SubscriptionStatus = (typeof subscriptionStatuses)[number];

export const assignSubscriptionSchema = z.object({
  planCode: z.string().min(1),
  status: z.enum(['trial', 'active', 'pending']).default('active'),
  periodMonths: z.number().int().min(1).max(60).default(1),
  trialDays: z.number().int().min(1).max(365).optional(),
  note: optionalText(500),
});
export const changeSubscriptionStatusSchema = z.object({
  status: z.enum(subscriptionStatuses),
  note: optionalText(500),
  periodEnd: z.iso.datetime().optional(),
});
export const featureOverrideSchema = z.object({
  featureCode: z.string().min(1),
  mode: z.enum(['grant', 'revoke']),
  expiresAt: z.iso.datetime().optional().nullable(),
  reason: requiredText(300),
});
export const moduleUpdateSchema = z.object({
  name: requiredText(80).optional(),
  description: optionalText(500),
  status: z.enum(['available', 'coming_soon', 'retired']).optional(),
  sortOrder: z.number().int().optional(),
});
export const subscriptionRequestSchema = z.object({ planCode: z.string().min(1), note: optionalText(500) });
