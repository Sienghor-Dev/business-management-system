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
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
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

  it('seeds effective-dated versions with no overlap: two bands for every scheme, plus pension phase 2 from Oct 2027', async () => {
    const schemes = (await owner.get('/finance/tax')).body.data.contributions as any[];
    for (const code of ['NSSF-PENSION', 'NSSF-HC', 'NSSF-OR']) {
      const versions = schemes.filter((s) => s.code === code).sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
      const expected = code === 'NSSF-PENSION'
        ? [['2022-10-01', '2026-10-31', '400000.0000', '1200000.0000', '2.000000', '2.000000'], ['2026-11-01', '2027-09-30', '600000.0000', '1500000.0000', '2.000000', '2.000000'], ['2027-10-01', null, '600000.0000', '1500000.0000', '4.000000', '4.000000']]
        : [['2026-11-01', null, '600000.0000', '1500000.0000']];
      const rows = versions.map((v) => [v.effectiveFrom, v.effectiveTo, v.wageFloor, v.wageCeiling, ...(code === 'NSSF-PENSION' ? [v.employeeRate, v.employerRate] : [])]);
      expect(code === 'NSSF-PENSION' ? rows : rows.slice(1)).toEqual(expected);
      if (code !== 'NSSF-PENSION') expect(rows[0]!.slice(1)).toEqual(['2026-10-31', '400000.0000', '1200000.0000']);
      for (const v of versions) {
        expect(v.verificationStatus).toBe('pending_adviser_verification');
        expect(v.calculationMethod).toBe('capped_actual_wage');
        expect(v.sourceReferences.length).toBeGreaterThan(0);
      }
      // No overlap: each version ends the day before the next starts.
      for (let i = 1; i < versions.length; i++) expect(new Date(`${versions[i - 1].effectiveTo}T00:00:00Z`).getTime() + 86400000).toBe(new Date(`${versions[i].effectiveFrom}T00:00:00Z`).getTime());
    }
    const band = schemes.find((s) => s.code === 'NSSF-OR' && s.effectiveFrom === '2026-11-01');
    expect(band.sourceReferences.map((r: any) => r.reference)).toEqual(expect.arrayContaining(['No. 234/26', 'No. 3135/26']));
  });

  it('the 0004 data migration versions a business still on the original (un-versioned) seed and leaves edited rows alone', async () => {
    const legacy = await ctx.registerBusiness();
    await legacy.post('/subscription/trials', { planCode: 'business' });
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

  it('the 0006 data migration adds pension phase 2 and sources to a business on the Phase 7 seed, without rewriting history', async () => {
    const legacy = await ctx.registerBusiness();
    await legacy.post('/subscription/trials', { planCode: 'business' });
    expect((await legacy.get('/finance/tax')).status).toBe(200);
    const org = legacy.orgId!;
    const cs = tables.contributionSchemes;
    await ctx.db.delete(cs).where(eq(cs.organizationId, org));
    const band = (from: string, to: string | null, floor: string, ceil: string) => ({ wageFloor: floor, wageCeiling: ceil, effectiveFrom: from, effectiveTo: to });
    await ctx.db.insert(cs).values([
      { organizationId: org, code: 'NSSF-PENSION', name: 'NSSF pension', employeeRate: '2', employerRate: '2', ...band('2022-10-01', '2026-10-31', '400000', '1200000') },
      { organizationId: org, code: 'NSSF-PENSION', name: 'NSSF pension', employeeRate: '2', employerRate: '2', ...band('2026-11-01', null, '600000', '1500000') },
      { organizationId: org, code: 'NSSF-OR', name: 'NSSF occupational risk', employerRate: '0.8', ...band('2026-11-01', null, '600000', '1500000') },
    ]);
    await ctx.db.delete(tables.incomeTaxRules).where(eq(tables.incomeTaxRules.organizationId, org));
    await ctx.db.execute(sql`DELETE FROM account_mappings WHERE organization_id = ${org} AND mapping_key LIKE 'income_tax_%'`);
    await ctx.db.execute(sql`DELETE FROM accounts WHERE organization_id = ${org} AND code = '2251'`);

    const all = readFileSync(join(MIGRATIONS_FOLDER, '0006_income_tax_prepayment_and_nssf_versions.sql'), 'utf8').split('--> statement-breakpoint');
    const data = all.slice(all.findIndex((st) => st.includes('Phase 8 data migration')));
    for (let run = 0; run < 2; run++) for (const st of data) await ctx.db.execute(sql.raw(st)); // idempotent: twice is the same as once

    const rows = await ctx.db.select().from(cs).where(eq(cs.organizationId, org)).orderBy(cs.code, cs.effectiveFrom);
    expect(rows.map((r) => [r.code, r.effectiveFrom, r.effectiveTo, r.employeeRate, r.employerRate, r.wageFloor])).toEqual([
      ['NSSF-OR', '2026-11-01', null, '0.000000', '0.800000', '600000.0000'],
      ['NSSF-PENSION', '2022-10-01', '2026-10-31', '2.000000', '2.000000', '400000.0000'], // history untouched
      ['NSSF-PENSION', '2026-11-01', '2027-09-30', '2.000000', '2.000000', '600000.0000'],
      ['NSSF-PENSION', '2027-10-01', null, '4.000000', '4.000000', '600000.0000'],
    ]);
    expect(rows.every((r) => r.sourceReferences.length > 0 && r.verificationStatus === 'pending_adviser_verification')).toBe(true);
    const rules = await ctx.db.select().from(tables.incomeTaxRules).where(eq(tables.incomeTaxRules.organizationId, org));
    expect(rules.map((r) => [r.kind, r.rate, r.paymentDueDay]).sort()).toEqual([['minimum_tax', '1.000000', null], ['prepayment', '1.000000', 20]]);
    const maps = await ctx.db.execute(sql`SELECT m.mapping_key, a.code FROM account_mappings m JOIN accounts a ON a.id = m.account_id WHERE m.organization_id = ${org} AND m.mapping_key LIKE 'income_tax_%' ORDER BY 1`);
    expect((maps as any).rows ?? maps).toEqual([
      { mapping_key: 'income_tax_expense', code: '7900' }, { mapping_key: 'income_tax_payable', code: '2250' },
      { mapping_key: 'income_tax_prepaid', code: '1440' }, { mapping_key: 'income_tax_prepayment_payable', code: '2251' },
    ]);
  });
});

describe('Phase 8 — NSSF pension phase 2 and administered versions', () => {
  let owner: Client;
  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
    for (const [code, salary] of [['LOW', '400000'], ['MID', '1000000'], ['HIGH', '4000000']] as const) {
      const e = await owner.post('/payroll/employees', { employeeCode: code, firstName: code, lastName: 'Staff', hireDate: '2024-01-01', taxResidency: 'resident', compensation: { salaryType: 'monthly', amount: salary, currency: 'KHR', effectiveFrom: '2024-01-01' } });
      employeeCodes.set(e.body.data.id, code);
    }
  });

  it('chooses the pension rate by contribution period: 2% + 2% for Sep 2027, 4% + 4% for Oct 2027 (never the oldest version)', async () => {
    const sep = await employerContributions(owner, { periodStart: '2027-09-01', periodEnd: '2027-09-30', paymentDate: '2027-09-30' });
    expect(Object.fromEntries(Object.entries(sep).map(([k, v]) => [k, v['NSSF-PENSION']]))).toEqual({ LOW: 12000, MID: 20000, HIGH: 30000 });
    const oct = await employerContributions(owner, { periodStart: '2027-10-01', periodEnd: '2027-10-31', paymentDate: '2027-10-31' });
    expect(oct).toEqual({
      LOW: { 'NSSF-PENSION': 24000, 'NSSF-HC': 15600, 'NSSF-OR': 4800 },
      MID: { 'NSSF-PENSION': 40000, 'NSSF-HC': 26000, 'NSSF-OR': 8000 },
      HIGH: { 'NSSF-PENSION': 60000, 'NSSF-HC': 39000, 'NSSF-OR': 12000 },
    });
  });

  it('the employee pension share follows the period too (4% from Oct 2027)', async () => {
    const runs = (await owner.get('/payroll/runs')).body.data as any;
    const run = (runs.items ?? runs).find((r: any) => r.periodStart === '2027-10-01');
    const detail = (await owner.get(`/payroll/runs/${run.id}`)).body.data;
    const high = detail.payslips.find((p: any) => employeeCodes.get(p.employeeId) === 'HIGH');
    const items = (await owner.get(`/payroll/runs/${run.id}/payslips/${high.id}`)).body.data.items;
    expect(items.filter((i: any) => i.itemType !== 'employer_contribution' && i.code === 'NSSF-PENSION').map((i: any) => Number(i.amount))).toEqual([60000]);
  });

  it('an administrator adds a version going forward only; the previous one is closed, not overwritten; the change is audited', async () => {
    const before = ((await owner.get('/finance/tax')).body.data.contributions as any[]).filter((s) => s.code === 'NSSF-OR');
    const back = await owner.post('/finance/tax/contributions/NSSF-OR/versions', { employeeRate: '0', employerRate: '1', wageFloor: '600000', wageCeiling: '1500000', effectiveFrom: '2026-12-01', legalReference: 'Test' });
    expect(back.status).toBe(201); // after the latest version start → allowed
    const dup = await owner.post('/finance/tax/contributions/NSSF-OR/versions', { employeeRate: '0', employerRate: '1.2', effectiveFrom: '2026-12-01', legalReference: 'Test' });
    expect(dup.status).toBe(422);
    const after = ((await owner.get('/finance/tax')).body.data.contributions as any[]).filter((s) => s.code === 'NSSF-OR').sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    expect(after).toHaveLength(before.length + 1);
    expect(after.map((v) => [v.effectiveFrom, v.effectiveTo, v.employerRate])).toEqual([['2008-01-01', '2026-10-31', '0.800000'], ['2026-11-01', '2026-11-30', '0.800000'], ['2026-12-01', null, '1.000000']]);
    expect(after[2].verificationStatus).toBe('pending_adviser_verification');
    // History: the Oct 2026 band is still there for past payrolls.
    const hist = await employerContributions(owner, { periodStart: '2026-10-01', periodEnd: '2026-10-31', paymentDate: '2026-10-31' });
    expect(hist.HIGH!['NSSF-OR']).toBe(9600);
    const logs = await ctx.db.select().from(tables.auditLogs).where(and(eq(tables.auditLogs.organizationId, owner.orgId!), eq(tables.auditLogs.action, 'tax.contribution_version_added')));
    expect(logs).toHaveLength(1);
    expect(logs[0]!.summary).toContain('from 2026-12-01 (was 0% / 0.8%)');
  });

  it('records adviser verification with who and when, audited; non-managers cannot change it', async () => {
    const pension = ((await owner.get('/finance/tax')).body.data.contributions as any[]).find((s) => s.code === 'NSSF-PENSION' && s.effectiveFrom === '2027-10-01');
    const res = await owner.post(`/finance/tax/contributions/${pension.id}/verification`, { status: 'verified', note: 'Checked against Sub-Decree 32 Khmer text by adviser' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ verificationStatus: 'verified', verificationNote: 'Checked against Sub-Decree 32 Khmer text by adviser', verifiedBy: expect.any(String), verifiedAt: expect.any(String) });
    const logs = await ctx.db.select().from(tables.auditLogs).where(and(eq(tables.auditLogs.organizationId, owner.orgId!), eq(tables.auditLogs.action, 'tax.contribution_verification')));
    expect(logs[0]!.changes).toEqual({ verificationStatus: { from: 'pending_adviser_verification', to: 'verified' } });
    const other = await ctx.registerBusiness();
    other.orgId = owner.orgId;
    expect((await other.post(`/finance/tax/contributions/${pension.id}/verification`, { status: 'verified', note: 'x' })).status).toBe(403);
  });
});
