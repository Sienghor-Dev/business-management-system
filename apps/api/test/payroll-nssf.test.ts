/**
 * Regression tests for audit findings F-05 and F-11 (promoted from apps/api/audit/payroll.audit.test.ts):
 * NSSF health care and occupational risk use the contributory wage band, and every scheme is
 * versioned (KHR 400,000–1,200,000 until Oct 2026, KHR 600,000–1,500,000 from Nov 2026).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { MIGRATIONS_FOLDER } from '../../../packages/database/src/migrate';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

const employeeCodes = new Map<string, string>();

async function employerContributions(owner: Client, run: { periodStart: string; periodEnd: string; paymentDate: string }) {
  const created = await owner.post('/payroll/runs', { name: `Run ${run.periodStart}`, ...run });
  expect(created.status, JSON.stringify(created.body)).toBe(201);
  const calc = await owner.post(`/payroll/runs/${created.body.data.id}/calculate`);
  expect(calc.status, JSON.stringify(calc.body)).toBe(200);
  const out: Record<string, Record<string, number>> = {};
  for (const slip of calc.body.data.payslips) {
    const items = (await owner.get(`/payroll/runs/${created.body.data.id}/payslips/${slip.id}`)).body.data.items;
    out[employeeCodes.get(slip.employeeId) ?? slip.employeeId] = Object.fromEntries(items.filter((i: any) => i.itemType === 'employer_contribution').map((i: any) => [i.code, Number(i.amount)]));
  }
  return out;
}

describe('F-05 / F-11 NSSF contributions', () => {
  let owner: Client;
  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    expect((await owner.post('/subscription/trials', { planCode: 'finance' })).status).toBe(201);
    for (const [code, salary] of [['LOW', '400000'], ['MID', '1000000'], ['HIGH', '4000000']] as const) {
      const e = await owner.post('/payroll/employees', { employeeCode: code, firstName: code, lastName: 'Staff', hireDate: '2024-01-01', taxResidency: 'resident', compensation: { salaryType: 'monthly', amount: salary, currency: 'KHR', effectiveFrom: '2024-01-01' } });
      expect(e.status, JSON.stringify(e.body)).toBe(201);
      employeeCodes.set(e.body.data.id, code);
    }
  });

  it('current band (from Nov 2026): floor 600,000 and ceiling 1,500,000 apply to pension, health care and occupational risk', async () => {
    const result = await employerContributions(owner, { periodStart: `${today().slice(0, 7)}-01`, periodEnd: today(), paymentDate: today() });
    expect(result).toEqual({
      LOW: { 'NSSF-PENSION': 12000, 'NSSF-HC': 15600, 'NSSF-OR': 4800 }, // below the floor → 600,000
      MID: { 'NSSF-PENSION': 20000, 'NSSF-HC': 26000, 'NSSF-OR': 8000 }, // inside the band → actual wage
      HIGH: { 'NSSF-PENSION': 30000, 'NSSF-HC': 39000, 'NSSF-OR': 12000 }, // above the ceiling → 1,500,000 (audit example, total 81,000)
    });
  });

  it('historical payroll (June 2025) uses the band in force then: KHR 400,000–1,200,000', async () => {
    const result = await employerContributions(owner, { periodStart: '2025-06-01', periodEnd: '2025-06-30', paymentDate: '2025-06-30' });
    expect(result).toEqual({
      LOW: { 'NSSF-PENSION': 8000, 'NSSF-HC': 10400, 'NSSF-OR': 3200 }, // 400,000 is the old floor
      MID: { 'NSSF-PENSION': 20000, 'NSSF-HC': 26000, 'NSSF-OR': 8000 },
      HIGH: { 'NSSF-PENSION': 24000, 'NSSF-HC': 31200, 'NSSF-OR': 9600 }, // old ceiling 1,200,000
    });
  });

  it('seeds each scheme as two effective-dated versions with no overlap', async () => {
    const schemes = (await owner.get('/finance/tax')).body.data.contributions as any[];
    for (const code of ['NSSF-PENSION', 'NSSF-HC', 'NSSF-OR']) {
      const versions = schemes.filter((s) => s.code === code).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
      expect(versions.map((v) => [v.wageFloor, v.wageCeiling, v.effectiveTo])).toEqual([
        ['400000.0000', '1200000.0000', '2026-10-31'],
        ['600000.0000', '1500000.0000', null],
      ]);
      expect(versions[1].effectiveFrom).toBe('2026-11-01');
    }
  });

  it('the 0004 data migration versions a business still on the original (un-versioned) seed and leaves edited rows alone', async () => {
    const legacy = await ctx.registerBusiness();
    await legacy.post('/subscription/trials', { planCode: 'finance' });
    expect((await legacy.get('/finance/tax')).status).toBe(200); // initializes Finance
    const org = legacy.orgId!;
    const cs = tables.contributionSchemes;
    // Recreate exactly what the pre-fix provisioning seeded, plus one row the business edited.
    await ctx.db.delete(cs).where(eq(cs.organizationId, org));
    await ctx.db.insert(cs).values([
      { organizationId: org, code: 'NSSF-PENSION', name: 'NSSF pension', employeeRate: '2', employerRate: '2', wageFloor: '600000', wageCeiling: '1500000', effectiveFrom: '2022-10-01' },
      { organizationId: org, code: 'NSSF-OR', name: 'NSSF occupational risk', employerRate: '0.8', effectiveFrom: '2008-01-01' },
      { organizationId: org, code: 'NSSF-HC', name: 'NSSF health care', employerRate: '2.6', wageFloor: '500000', effectiveFrom: '2016-01-01' }, // edited by the business
    ]);
    const statements = readFileSync(join(MIGRATIONS_FOLDER, '0004_audit_integrity_rules.sql'), 'utf8').split('--> statement-breakpoint').slice(-2);
    for (const st of statements) await ctx.db.execute(sql.raw(st));
    const rows = await ctx.db.select().from(cs).where(and(eq(cs.organizationId, org))).orderBy(cs.code, cs.effectiveFrom);
    expect(rows.map((r) => [r.code, r.effectiveFrom, r.effectiveTo, r.wageFloor, r.wageCeiling])).toEqual([
      ['NSSF-HC', '2016-01-01', null, '500000.0000', null],
      ['NSSF-OR', '2008-01-01', '2026-10-31', '400000.0000', '1200000.0000'],
      ['NSSF-OR', '2026-11-01', null, '600000.0000', '1500000.0000'],
      ['NSSF-PENSION', '2022-10-01', '2026-10-31', '400000.0000', '1200000.0000'],
      ['NSSF-PENSION', '2026-11-01', null, '600000.0000', '1500000.0000'],
    ]);
  });
});
