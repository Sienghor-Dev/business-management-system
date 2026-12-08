import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { setupTestApp, type Client, type TestContext } from '../test/helpers';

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

describe('AUD-SEC cross-tenant references not covered by test/tenant-isolation.test.ts', () => {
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

  it('manual journals and opening balances must not accept another tenant\'s customer/supplier as party', async () => {
    const accounts = (await b.get('/finance/accounts')).body.data;
    const ar = accounts.find((x: any) => x.code === '1200').id;
    const rev = accounts.find((x: any) => x.code === '4900').id;
    const j = await b.post('/finance/journals', { entryDate: today(), description: 'probe', lines: [{ accountId: ar, debit: '1', partyType: 'customer', partyId: A.customer }, { accountId: rev, credit: '1' }] });
    const ob = await b.put('/finance/opening-balances', { asOfDate: today(), lines: [{ accountId: ar, debit: '5', partyType: 'customer', partyId: A.customer }, { accountId: rev, credit: '5' }], inventory: [] });
    const leaked = JSON.stringify((await b.get('/finance/opening-balances')).body).includes('Secret Customer of A') || JSON.stringify(ob.body).includes('Secret Customer of A');
    expect({ journal: j.status, leaked }).toEqual({ journal: expect.toSatisfy((s: number) => [404, 422].includes(s)), leaked: false });
  });
});

describe('AUD-ENT Finance/Payroll/Tax APIs for a Free business (hand-built HTTP requests)', () => {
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
