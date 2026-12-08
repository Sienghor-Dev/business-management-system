/**
 * Cross-tenant references inside request bodies, and backend entitlement enforcement for a Free
 * tenant (promoted from apps/api/audit/security.audit.test.ts; F-14 regression included).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { findPgError } from '../src/shared/errors';
import { setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
let a: Client;
let b: Client;
const A: Record<string, string> = {};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());

beforeAll(async () => {
  ctx = await setupTestApp();
  a = await ctx.registerBusiness({ businessName: 'Tenant A' });
  b = await ctx.registerBusiness({ businessName: 'Tenant B' });
  for (const c of [a, b]) await c.post('/subscription/trials', { planCode: 'business' });
  A.customer = (await a.post('/finance/customers', { name: 'Secret Customer of A' })).body.data.id;
  A.supplier = (await a.post('/finance/suppliers', { name: 'Secret Supplier of A' })).body.data.id;
  A.unit = (await a.get('/units')).body.data[0].id;
  A.location = (await a.get('/locations')).body.data[0].id;
  A.taxCode = (await a.get('/finance/tax')).body.data.codes.find((c: any) => c.code === 'VAT10').id;
  A.role = (await a.get('/roles')).body.data.find((r: any) => r.templateKey === 'manager').id;
  A.product = (await a.post('/products', { name: 'A Cola', sku: 'A-COLA', sellingPrice: '1000', initialStock: '10' })).body.data.id;
  for (const [k, v] of Object.entries(A)) expect(v, k).toBeTruthy();
});
afterAll(async () => ctx.close());

describe('cross-tenant references in request bodies', () => {
  it('foreign ids in bodies are rejected (product unit/tax code, sale customer, transfer location, member roles)', async () => {
    const bProduct = (await b.post('/products', { name: 'B Tea', sku: 'B-TEA', sellingPrice: '1000', initialStock: '5' })).body.data.id;
    const bLocation = (await b.get('/locations')).body.data[0].id;
    const results: Record<string, number> = {};
    results.productForeignUnit = (await b.post('/products', { name: 'X', sku: 'X-U', sellingPrice: '1', unitId: A.unit })).status;
    results.productForeignTaxCode = (await b.post('/products', { name: 'Y', sku: 'Y-T', sellingPrice: '1', taxCodeId: A.taxCode })).status;
    results.saleForeignCustomer = (await b.post('/sales', { customerId: A.customer, lines: [{ productId: bProduct, quantity: '1' }], payments: [{ method: 'credit', amount: '1000' }] })).status;
    results.transferForeignLocation = (await b.post('/stock/transfers', { fromLocationId: bLocation, toLocationId: A.location, lines: [{ productId: bProduct, quantity: '1' }] })).status;
    results.userForeignRole = (await b.post('/users', { name: 'Z', email: `z-${Date.now()}@example.com`, temporaryPassword: 'temporary-password-123', roleIds: [A.role] })).status;
    for (const [k, v] of Object.entries(results)) expect([403, 404, 422], k).toContain(v);
  });

  it('F-14: manual journals and opening balances reject a party from another tenant, of the wrong type, or unknown', async () => {
    const accounts = (await b.get('/finance/accounts')).body.data;
    const ar = accounts.find((x: any) => x.code === '1200').id;
    const rev = accounts.find((x: any) => x.code === '4900').id;
    const line = (party: Record<string, unknown>) => ({ entryDate: today(), description: 'probe', lines: [{ accountId: ar, debit: '1', ...party }, { accountId: rev, credit: '1' }] });
    const bCustomer = (await b.post('/finance/customers', { name: 'B customer' })).body.data.id;
    const bSupplier = (await b.post('/finance/suppliers', { name: 'B supplier' })).body.data.id;
    const statuses = {
      foreignCustomer: (await b.post('/finance/journals', line({ partyType: 'customer', partyId: A.customer }))).status,
      foreignSupplier: (await b.post('/finance/journals', line({ partyType: 'supplier', partyId: A.supplier }))).status,
      wrongType: (await b.post('/finance/journals', line({ partyType: 'customer', partyId: bSupplier }))).status,
      unknown: (await b.post('/finance/journals', line({ partyType: 'customer', partyId: crypto.randomUUID() }))).status,
      openingForeign: (await b.put('/finance/opening-balances', { asOfDate: today(), lines: [{ accountId: ar, debit: '5', partyType: 'customer', partyId: A.customer }, { accountId: rev, credit: '5' }], inventory: [] })).status,
      ownCustomer: (await b.post('/finance/journals', line({ partyType: 'customer', partyId: bCustomer }))).status,
    };
    expect(statuses).toEqual({ foreignCustomer: 404, foreignSupplier: 404, wrongType: 404, unknown: 404, openingForeign: 404, ownCustomer: 201 });
    expect(JSON.stringify((await b.get('/finance/opening-balances')).body)).not.toContain('Secret Customer of A');
  });

  it('F-14: the journal line trigger rejects a foreign party even when the application is bypassed', async () => {
    const userId = (await b.get('/me')).body.data.user.id;
    const own = await ctx.db.select().from(tables.journalLines).where(eq(tables.journalLines.organizationId, b.orgId!)).limit(1);
    const [entry] = await ctx.db
      .insert(tables.journalEntries)
      .values({ organizationId: b.orgId!, entryNo: `D-${crypto.randomUUID().slice(0, 6)}`, entryDate: today(), entryType: 'manual', description: 'direct', currency: 'KHR', totalDebit: '1', totalCredit: '1', status: 'draft', createdBy: userId })
      .returning({ id: tables.journalEntries.id });
    const draft = entry!.id;
    const err = await ctx.db
      .insert(tables.journalLines)
      .values({ entryId: draft, organizationId: b.orgId!, lineNo: 1, entryDate: today(), accountId: own[0]!.accountId, debit: '1', credit: '0', currency: 'KHR', exchangeRate: '1', partyType: 'customer', partyId: A.customer })
      .then(() => null, (e) => findPgError(e)?.message);
    expect(err).toMatch(/party does not exist/);
  });
});

describe('Finance/Payroll/Attachments APIs for a Free business (hand-built HTTP requests)', () => {
  it('every /finance, /payroll and /attachments route returns 402/403, never 2xx', async () => {
    const free = await ctx.registerBusiness({ businessName: 'Free Only' });
    const spec = (await free.get('/openapi.json')).body ?? (await ctx.client().get('/openapi.json')).body;
    const paths = Object.entries<any>(spec.paths ?? {});
    const leaks: string[] = [];
    let probed = 0;
    for (const [path, ops] of paths) {
      if (!/^\/api\/v1\/(finance|payroll|attachments)/.test(path)) continue;
      for (const method of Object.keys(ops)) {
        const concrete = path.replace('/api/v1', '').replace(/\{[^}]+\}/g, '00000000-0000-4000-8000-000000000000');
        const r = await free.request(method.toUpperCase(), concrete, method === 'get' ? undefined : {});
        probed++;
        if (r.status < 300 || ![401, 402, 403].includes(r.status)) leaks.push(`${method.toUpperCase()} ${path} → ${r.status}`);
      }
    }
    expect(probed).toBeGreaterThan(80);
    expect(leaks).toEqual([]);
  });
});
