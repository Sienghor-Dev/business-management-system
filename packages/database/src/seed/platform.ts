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

/** Advanced POS and loyalty: the Pro tier, and part of Business. */
const PRO_FEATURES = ['pos_advanced.offline', 'pos_advanced.options', 'pos_advanced.tables', 'pos_advanced.hardware', 'crm.loyalty'];

/**
 * Initial commercial configuration: Free, then the Pro and Business tiers, and Multi-branch as the one
 * add-on (docs/plans/cambodia-packages.md). The earlier add-ons (finance, pos_advanced, crm) exist only on
 * databases created before migration 0017, which moved their subscribers into the tiers and retired them.
 * Prices are in dollars and in riel (៛4,000 per dollar, kept round for KHQR). These are starting values
 * only: platform administrators change plans, prices, limits and entitlements in the admin UI. Re-running
 * the seed never overwrites an existing plan.
 */
export const INITIAL_PLANS: PlanSeed[] = [
  {
    code: 'free',
    name: 'Free',
    description: 'Sell, track stock and know your customers: products, inventory, point of sale, customer profiles and reports.',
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
    code: 'pro',
    name: 'Pro',
    description: 'For cafés, restaurants and shops: sell offline, item options, tables and open bills, receipt and kitchen printers, cash drawer and loyalty points.',
    trialDays: 14,
    sortOrder: 10,
    features: [...PRO_FEATURES],
    limits: { 'users.max': 10, 'products.max': null },
    prices: [
      { currency: 'USD', amount: '9.0000', interval: 'month' },
      { currency: 'USD', amount: '90.0000', interval: 'year' },
      { currency: 'KHR', amount: '36000.0000', interval: 'month' },
      { currency: 'KHR', amount: '360000.0000', interval: 'year' },
    ],
  },
  {
    code: 'business',
    name: 'Business',
    description: 'Everything in Pro plus purchasing, expenses, accounting, cash & bank, tax and payroll — for registered businesses that keep proper books.',
    trialDays: 14,
    sortOrder: 20,
    features: [
      ...PRO_FEATURES,
      'finance.purchasing', 'finance.costing', 'finance.expenses', 'finance.ledger', 'finance.cash_bank',
      'finance.cash_closing', 'finance.closing', 'finance.receivables', 'finance.reports',
      'tax.engine', 'tax.reports', 'payroll.core',
    ],
    limits: { 'users.max': 20, 'products.max': null },
    prices: [
      { currency: 'USD', amount: '25.0000', interval: 'month' },
      { currency: 'USD', amount: '250.0000', interval: 'year' },
      { currency: 'KHR', amount: '100000.0000', interval: 'month' },
      { currency: 'KHR', amount: '1000000.0000', interval: 'year' },
    ],
  },
  {
    code: 'multi_location',
    name: 'Multi-branch',
    description: 'Run more than one store or warehouse, with transfers between them. Add it to any plan.',
    isAddon: true,
    trialDays: 14,
    sortOrder: 30,
    features: ['multi_location.locations'],
    limits: { 'locations.max': null },
    prices: [
      { currency: 'USD', amount: '12.0000', interval: 'month' },
      { currency: 'USD', amount: '120.0000', interval: 'year' },
      { currency: 'KHR', amount: '48000.0000', interval: 'month' },
      { currency: 'KHR', amount: '480000.0000', interval: 'year' },
    ],
  },
  {
    code: 'payroll',
    name: 'Payroll',
    description: 'Payroll processing as a standalone add-on (included in Business).',
    isAddon: true,
    isPublic: false,
    sortOrder: 40,
    features: ['payroll.core'],
    prices: [
      { currency: 'USD', amount: '12.0000', interval: 'month' },
      { currency: 'KHR', amount: '48000.0000', interval: 'month' },
    ],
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
