import { sql } from 'drizzle-orm';
import { type LIMIT_KEYS, MODULES, PERMISSIONS } from '@bms/contracts';
import type { DbExecutor } from '../client';
import { features, modules, permissions, planFeatures, planLimits, planPrices, plans } from '../schema';

interface PlanSeed {
  code: string;
  name: string;
  description: string;
  isDefault?: boolean;
  isAddon?: boolean;
  isPublic?: boolean;
  trialDays?: number;
  sortOrder: number;
  features: string[];
  limits?: Partial<Record<keyof typeof LIMIT_KEYS, number | null>>;
  prices?: { currency: string; amount: string; interval: 'month' | 'year' }[];
}

/**
 * Initial commercial configuration. These are starting values only: platform
 * administrators change plans, prices, limits and entitlements in the admin UI.
 * Re-running the seed never overwrites an existing plan.
 */
export const INITIAL_PLANS: PlanSeed[] = [
  {
    code: 'free',
    name: 'Free — Stock Management',
    description: 'Products, inventory, basic POS, users and basic reports. Free forever.',
    isDefault: true,
    sortOrder: 0,
    features: [
      'core.users', 'core.settings', 'core.audit',
      'inventory.products', 'inventory.stock', 'inventory.counts', 'inventory.transfers',
      'sales.pos', 'sales.refunds', 'reports.basic', 'crm.customers',
    ],
    limits: { 'users.max': 5, 'products.max': 2000, 'locations.max': 1 },
  },
  {
    code: 'finance',
    name: 'Finance & Accounting',
    description: 'Purchasing and costing, expenses, general ledger, cash & bank, tax, payroll, closing and financial statements.',
    isAddon: true,
    trialDays: 14,
    sortOrder: 10,
    features: [
      'finance.purchasing', 'finance.costing', 'finance.expenses', 'finance.ledger', 'finance.cash_bank',
      'finance.cash_closing', 'finance.closing', 'finance.receivables', 'finance.reports',
      'tax.engine', 'tax.reports', 'payroll.core',
    ],
    limits: { 'users.max': 15 },
    prices: [
      { currency: 'USD', amount: '29.0000', interval: 'month' },
      { currency: 'USD', amount: '290.0000', interval: 'year' },
    ],
  },
  {
    code: 'payroll',
    name: 'Payroll',
    description: 'Payroll processing as a standalone add-on (bundled in Finance & Accounting by default).',
    isAddon: true,
    isPublic: false,
    sortOrder: 20,
    features: ['payroll.core'],
    prices: [{ currency: 'USD', amount: '12.0000', interval: 'month' }],
  },
  {
    code: 'multi_location',
    name: 'Multi-warehouse & Branches',
    description: 'Run multiple stores and warehouses with transfers between them.',
    isAddon: true,
    trialDays: 14,
    sortOrder: 30,
    features: ['multi_location.locations'],
    limits: { 'locations.max': null },
    prices: [{ currency: 'USD', amount: '15.0000', interval: 'month' }],
  },
  {
    code: 'crm',
    name: 'CRM & Loyalty',
    description: 'Loyalty points customers earn on purchases and redeem at the till.',
    isAddon: true,
    trialDays: 14,
    sortOrder: 40,
    features: ['crm.loyalty'],
    prices: [{ currency: 'USD', amount: '9.0000', interval: 'month' }],
  },
  {
    code: 'pos_advanced',
    name: 'Advanced POS',
    description: 'Keep selling when the internet drops, offer item options such as size and toppings, keep bills open per table, and print to receipt and kitchen printers.',
    isAddon: true,
    trialDays: 14,
    sortOrder: 50,
    features: ['pos_advanced.offline', 'pos_advanced.options', 'pos_advanced.tables', 'pos_advanced.hardware'],
    prices: [{ currency: 'USD', amount: '12.0000', interval: 'month' }],
  },
];

/** Idempotent: safe to run on every deploy. */
export async function seedPlatformCatalog(db: DbExecutor): Promise<void> {
  // Modules & features mirror the code catalog (code is the source of truth for what exists).
  for (const [i, m] of MODULES.entries()) {
    const [row] = await db
      .insert(modules)
      .values({ code: m.code, name: m.name, description: m.description, status: m.status, isCore: 'core' in m && m.core === true, sortOrder: i * 10 })
      .onConflictDoUpdate({ target: modules.code, set: { isCore: sql`excluded.is_core` } })
      .returning({ id: modules.id });
    for (const f of m.features) {
      await db
        .insert(features)
        .values({ code: f.code, moduleId: row!.id, name: f.name, description: f.description })
        .onConflictDoUpdate({ target: features.code, set: { moduleId: row!.id, name: f.name, description: f.description } });
    }
  }

  for (const perm of PERMISSIONS) {
    await db
      .insert(permissions)
      .values({ code: perm.code, featureCode: perm.feature, groupName: perm.group, description: perm.description })
      .onConflictDoUpdate({
        target: permissions.code,
        set: { featureCode: perm.feature, groupName: perm.group, description: perm.description },
      });
  }

  const featureRows = await db.select({ id: features.id, code: features.code }).from(features);
  const featureId = new Map(featureRows.map((f) => [f.code, f.id]));

  for (const p of INITIAL_PLANS) {
    const inserted = await db
      .insert(plans)
      .values({
        code: p.code,
        name: p.name,
        description: p.description,
        isDefault: p.isDefault ?? false,
        isAddon: p.isAddon ?? false,
        isPublic: p.isPublic ?? true,
        trialDays: p.trialDays ?? 0,
        sortOrder: p.sortOrder,
      })
      .onConflictDoNothing({ target: plans.code })
      .returning({ id: plans.id });
    const planId = inserted[0]?.id;
    if (!planId) continue; // already configured by an administrator — leave untouched
    for (const code of p.features) {
      const fid = featureId.get(code);
      if (!fid) throw new Error(`Seed references unknown feature ${code}`);
      await db.insert(planFeatures).values({ planId, featureId: fid }).onConflictDoNothing();
    }
    for (const [key, value] of Object.entries(p.limits ?? {})) {
      await db.insert(planLimits).values({ planId, limitKey: key, limitValue: value ?? null }).onConflictDoNothing();
    }
    for (const price of p.prices ?? []) {
      await db.insert(planPrices).values({ planId, ...price });
    }
  }
}
