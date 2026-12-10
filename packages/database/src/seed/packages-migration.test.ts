import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from '../schema';
import type { Database } from '../client';
import { MIGRATIONS_FOLDER } from '../migrate';
import { seedPlatformCatalog } from './platform';

/**
 * Migration 0017 on a database that still sells the old add-ons: its subscribers move into Pro and Business
 * and the old plans are retired, without anyone losing access. Then 0018 (riel prices) and 0019, which folds
 * Business into Pro and turns Multi-branch into the top plan.
 */
let client: PGlite;
let dir: string;
const q = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await client.query<T>(text, params)).rows;
const runMigration = async (file: string) => {
  const text = readFileSync(join(MIGRATIONS_FOLDER, file), 'utf8');
  for (const statement of text.split('--> statement-breakpoint')) await client.exec(statement);
};
const run0017 = () => runMigration('0017_cambodia_packages.sql');
const run0019 = () => runMigration('0019_three_plans.sql');
const featuresOf = async (code: string) =>
  (await q<{ code: string }>('SELECT f.code FROM plan_features pf JOIN plans p ON p.id = pf.plan_id JOIN features f ON f.id = pf.feature_id WHERE p.code = $1', [code])).map((r) => r.code);
const activePrices = async (code: string) =>
  (await q<{ amount: string; currency: string; interval: string }>(
    'SELECT pp.amount::text AS amount, pp.currency, pp.interval FROM plan_prices pp JOIN plans p ON p.id = pp.plan_id WHERE p.code = $1 AND pp.active ORDER BY pp.currency DESC, pp.interval',
    [code],
  )).map((r) => `${Number(r.amount)} ${r.currency}/${r.interval}`);
const planOf = async (subscriptionId: string | undefined) => (await q<{ code: string }>('SELECT p.code FROM subscriptions s JOIN plans p ON p.id = s.plan_id WHERE s.id = $1', [subscriptionId]))[0]!.code;

const org = async (slug: string) => (await q<{ id: string }>(`INSERT INTO organizations (name, slug) VALUES ($1, $1) RETURNING id`, [slug]))[0]!.id;
const sub = async (orgId: string, plan: string, status: string) =>
  (
    await q<{ id: string }>(
      `INSERT INTO subscriptions (organization_id, plan_id, status, price_id, current_period_end, trial_ends_at)
       SELECT $1, p.id, $3, (SELECT id FROM plan_prices WHERE plan_id = p.id AND currency = 'USD' AND interval = 'month' AND active LIMIT 1),
         CASE WHEN $3 = 'active' THEN now() + interval '20 days' END,
         CASE WHEN $3 = 'trial' THEN now() + interval '5 days' END
       FROM plans p WHERE p.code = $2 RETURNING id`,
      [orgId, plan, status],
    )
  )[0]!.id;

const ids: Record<string, string> = {};

beforeAll(async () => {
  // The database as it was before 0017: every migration up to 0016, and the add-on catalogue.
  dir = mkdtempSync(join(tmpdir(), 'bms-0017-'));
  cpSync(MIGRATIONS_FOLDER, dir, { recursive: true });
  const journalPath = join(dir, 'meta', '_journal.json');
  const journal = JSON.parse(readFileSync(journalPath, 'utf8'));
  journal.entries = journal.entries.filter((e: { tag: string }) => e.tag < '0017');
  writeFileSync(journalPath, JSON.stringify(journal));
  client = new PGlite();
  const db = drizzle({ client, schema, casing: 'snake_case' });
  await migrate(db, { migrationsFolder: dir });
  await seedPlatformCatalog(db as unknown as Database);
  await client.exec(`
    DELETE FROM plans WHERE code IN ('pro', 'business');
    DELETE FROM plan_prices WHERE currency = 'KHR';
    UPDATE plans SET name = 'Multi-warehouse & Branches', is_addon = true WHERE code = 'multi_location';
    DELETE FROM plan_features WHERE plan_id = (SELECT id FROM plans WHERE code = 'multi_location')
      AND feature_id <> (SELECT id FROM features WHERE code = 'multi_location.locations');
    DELETE FROM plan_limits WHERE plan_id = (SELECT id FROM plans WHERE code = 'multi_location') AND limit_key <> 'locations.max';
    DELETE FROM plan_prices WHERE interval = 'year' AND plan_id = (SELECT id FROM plans WHERE code = 'multi_location');
    UPDATE plan_prices SET amount = 15 WHERE plan_id = (SELECT id FROM plans WHERE code = 'multi_location');
    INSERT INTO plans (code, name, is_addon, trial_days, sort_order) VALUES
      ('finance', 'Finance & Accounting', true, 14, 10), ('crm', 'CRM & Loyalty', true, 14, 40), ('pos_advanced', 'Advanced POS', true, 14, 50);
    INSERT INTO plan_features (plan_id, feature_id)
    SELECT p.id, f.id FROM plans p JOIN features f ON
      (p.code = 'finance' AND (f.code LIKE 'finance.%' OR f.code LIKE 'tax.%' OR f.code = 'payroll.core'))
      OR (p.code = 'crm' AND f.code = 'crm.loyalty')
      -- Features added after 0017 (recipes, 0020) were never on the old add-on.
      OR (p.code = 'pos_advanced' AND f.code LIKE 'pos_advanced.%' AND f.code <> 'pos_advanced.recipes');
    INSERT INTO plan_limits (plan_id, limit_key, limit_value) SELECT id, 'users.max', 15 FROM plans WHERE code = 'finance';
    INSERT INTO plan_prices (plan_id, currency, amount, interval)
    SELECT id, 'USD', CASE code WHEN 'finance' THEN 29 WHEN 'crm' THEN 9 ELSE 12 END, 'month' FROM plans WHERE code IN ('finance', 'crm', 'pos_advanced');
  `);
  ids.cafe = await org('cafe');
  ids.cafeFinance = await sub(ids.cafe, 'finance', 'active');
  ids.cafePos = await sub(ids.cafe, 'pos_advanced', 'trial');
  ids.cafeCrm = await sub(ids.cafe, 'crm', 'active');
  ids.shop = await org('shop');
  ids.shopCrmOld = await sub(ids.shop, 'crm', 'expired');
  await q(`INSERT INTO subscription_requests (organization_id, plan_id) SELECT $1, id FROM plans WHERE code = 'pos_advanced'`, [ids.shop]);
  await run0017();
});

afterAll(async () => {
  await client.close();
  rmSync(dir, { recursive: true, force: true });
});

describe('migration 0017: packages for Cambodia', () => {
  it('creates Pro and Business holding everything the old add-ons held', async () => {
    const features = featuresOf;
    const pro = await features('pro');
    const business = await features('business');
    expect(pro.sort()).toEqual(['crm.loyalty', 'pos_advanced.hardware', 'pos_advanced.offline', 'pos_advanced.options', 'pos_advanced.tables']);
    for (const old of ['finance', 'crm', 'pos_advanced']) for (const f of await features(old)) expect(business).toContain(f);
    const prices = await q<{ code: string; amount: string; interval: string }>(
      `SELECT p.code, pp.amount::text AS amount, pp.interval FROM plan_prices pp JOIN plans p ON p.id = pp.plan_id WHERE pp.currency = 'USD' AND p.code IN ('pro', 'business', 'multi_location') ORDER BY p.code, pp.interval`,
    );
    expect(prices.map((p) => `${p.code} ${Number(p.amount)}/${p.interval}`)).toEqual([
      'business 25/month', 'business 250/year', 'multi_location 12/month', 'multi_location 120/year', 'pro 9/month', 'pro 90/year',
    ]);
  });

  it('moves live subscriptions into the tiers and keeps the second of two on its old plan', async () => {
    expect(await planOf(ids.cafeFinance)).toBe('business');
    expect(await planOf(ids.cafeCrm)).toBe('pro'); // paid beats the Advanced POS trial
    expect(await planOf(ids.cafePos)).toBe('pos_advanced'); // keeps running until its trial ends
    expect(await planOf(ids.shopCrmOld)).toBe('crm'); // history stays as it was
    const [moved] = await q<{ price: string }>('SELECT pp.amount::text AS price FROM subscriptions s JOIN plan_prices pp ON pp.id = s.price_id WHERE s.id = $1', [ids.cafeFinance]);
    expect(Number(moved!.price)).toBe(25);
    const events = await q<{ event_type: string; data: { fromPlan: string; toPlan: string } }>('SELECT event_type, data FROM subscription_events WHERE organization_id = $1', [ids.cafe]);
    expect(events.map((e) => `${e.event_type} ${e.data.fromPlan}->${e.data.toPlan}`).sort()).toEqual(['plan_changed crm->pro', 'plan_changed finance->business']);
  });

  it('points open requests at the tier and stops selling the old add-ons', async () => {
    const [request] = await q<{ code: string }>('SELECT p.code FROM subscription_requests r JOIN plans p ON p.id = r.plan_id WHERE r.organization_id = $1', [ids.shop]);
    expect(request!.code).toBe('pro');
    const old = await q<{ code: string; status: string; is_public: boolean }>(`SELECT code, status, is_public FROM plans WHERE code IN ('finance', 'crm', 'pos_advanced')`);
    expect(old.every((p) => p.status === 'archived' && !p.is_public)).toBe(true);
  });

  it('changes nothing when run again', async () => {
    const before = await q('SELECT count(*)::int AS n FROM subscription_events');
    await run0017();
    expect(await q('SELECT count(*)::int AS n FROM subscription_events')).toEqual(before);
    expect(await planOf(ids.cafePos)).toBe('pos_advanced');
  });

  it('0018 adds riel prices beside the dollar prices, once', async () => {
    const run0018 = () => client.exec(readFileSync(join(MIGRATIONS_FOLDER, '0018_riel_prices.sql'), 'utf8'));
    await run0018();
    await run0018();
    const rows = await q<{ code: string; amount: string; interval: string }>(
      `SELECT p.code, pp.amount::text AS amount, pp.interval FROM plan_prices pp JOIN plans p ON p.id = pp.plan_id WHERE pp.currency = 'KHR' AND p.code IN ('pro', 'business') ORDER BY p.code, pp.interval`,
    );
    expect(rows.map((r) => `${r.code} ${Number(r.amount)}/${r.interval}`)).toEqual(['business 100000/month', 'business 1000000/year', 'pro 36000/month', 'pro 360000/year']);
  });
});

describe('migration 0019: three plans', () => {
  beforeAll(async () => {
    // State before 0019: the cafe holds Business (from Finance) and Pro (from CRM & Loyalty) side by side.
    ids.bakery = await org('bakery');
    ids.bakeryBusiness = await sub(ids.bakery, 'business', 'active');
    ids.chain = await org('chain');
    ids.chainBranches = await sub(ids.chain, 'multi_location', 'active');
    await q(`INSERT INTO subscription_requests (organization_id, plan_id) SELECT $1, id FROM plans WHERE code = 'business'`, [ids.chain]);
    await run0019();
  });

  it('gives Pro everything Business sold, and Multi-branch everything Pro sells', async () => {
    const pro = await featuresOf('pro');
    for (const f of await featuresOf('business')) expect(pro).toContain(f);
    const branches = await featuresOf('multi_location');
    for (const f of pro) expect(branches).toContain(f);
    expect(branches).toContain('multi_location.locations');
    const limits = await q<{ code: string; limit_key: string; limit_value: number | null }>(
      `SELECT p.code, l.limit_key, l.limit_value FROM plan_limits l JOIN plans p ON p.id = l.plan_id WHERE p.code IN ('pro', 'multi_location') ORDER BY p.code, l.limit_key`,
    );
    expect(limits.map((l) => `${l.code} ${l.limit_key}=${l.limit_value ?? 'unlimited'}`)).toEqual([
      'multi_location locations.max=unlimited', 'multi_location products.max=unlimited', 'multi_location users.max=unlimited',
      'pro locations.max=1', 'pro products.max=unlimited', 'pro users.max=20',
    ]);
  });

  it('sells Multi-branch as a plan at $19, and keeps an existing subscriber on the old price', async () => {
    const [plan] = await q<{ is_addon: boolean }>(`SELECT is_addon FROM plans WHERE code = 'multi_location'`);
    expect(plan!.is_addon).toBe(false);
    expect(await activePrices('multi_location')).toEqual(['19 USD/month', '190 USD/year', '76000 KHR/month', '760000 KHR/year']);
    expect(await activePrices('pro')).toEqual(['9 USD/month', '90 USD/year', '36000 KHR/month', '360000 KHR/year']);
    const [kept] = await q<{ price: string }>('SELECT pp.amount::text AS price FROM subscriptions s JOIN plan_prices pp ON pp.id = s.price_id WHERE s.id = $1', [ids.chainBranches]);
    expect(Number(kept!.price)).toBe(12);
  });

  it('moves Business subscribers to Pro at the Pro price, unless they already have Pro', async () => {
    expect(await planOf(ids.bakeryBusiness)).toBe('pro');
    const [moved] = await q<{ price: string }>('SELECT pp.amount::text AS price FROM subscriptions s JOIN plan_prices pp ON pp.id = s.price_id WHERE s.id = $1', [ids.bakeryBusiness]);
    expect(Number(moved!.price)).toBe(9);
    const events = await q<{ data: { fromPlan: string; toPlan: string } }>(`SELECT data FROM subscription_events WHERE organization_id = $1`, [ids.bakery]);
    expect(events.map((e) => `${e.data.fromPlan}->${e.data.toPlan}`)).toEqual(['business->pro']);
    expect(await planOf(ids.cafeFinance)).toBe('business'); // the cafe's Pro already covers it; it runs out on its own
  });

  it('points open requests at Pro and stops selling Business', async () => {
    const [request] = await q<{ code: string }>('SELECT p.code FROM subscription_requests r JOIN plans p ON p.id = r.plan_id WHERE r.organization_id = $1', [ids.chain]);
    expect(request!.code).toBe('pro');
    const [business] = await q<{ status: string; is_public: boolean }>(`SELECT status, is_public FROM plans WHERE code = 'business'`);
    expect(business).toEqual({ status: 'archived', is_public: false });
  });

  it('changes nothing when run again', async () => {
    const before = await q('SELECT count(*)::int AS n FROM subscription_events');
    const prices = await activePrices('multi_location');
    await run0019();
    expect(await q('SELECT count(*)::int AS n FROM subscription_events')).toEqual(before);
    expect(await activePrices('multi_location')).toEqual(prices);
  });
});
