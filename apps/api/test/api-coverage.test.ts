import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type ApiResponse, type Client, type TestContext } from './helpers';

/**
 * Happy-path coverage for endpoints the scenario tests don't otherwise reach:
 * each call must succeed against a real database. (Run with OPENAPI_CAPTURE_DIR
 * these responses also feed the per-endpoint response schemas in the OpenAPI document.)
 */
let ctx: TestContext;
let owner: Client;
let admin: Client;
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Phnom_Penh' }).format(new Date());
const ok = <T extends ApiResponse>(r: T, what: string) => {
  expect(r.status, `${what}: ${JSON.stringify(r.body).slice(0, 300)}`).toBeLessThan(300);
  return r.body?.data;
};
const S: Record<string, any> = {};

beforeAll(async () => {
  ctx = await setupTestApp();
  owner = await ctx.registerBusiness({ businessName: 'Coverage Co' });
  admin = await ctx.registerBusiness({ email: `cov-admin-${Date.now()}@example.com` });
  await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
  await owner.post('/subscription/trials', { planCode: 'business' });
  await owner.post('/subscription/trials', { planCode: 'multi_location' });
});
afterAll(async () => ctx.close());

describe('API coverage: platform foundation', () => {
  it('organization, theme, locations, preferences', async () => {
    ok(await owner.get('/organization'), 'get org');
    ok(await owner.patch('/organization', { legalName: 'Coverage Co., Ltd.', phone: '012 345 678' }), 'patch org');
    ok(await owner.put('/organization/theme', { primary: '#0f766e', accent: '#f59e0b', neutral: 'zinc', radius: 'round', density: 'compact' }), 'theme');
    ok(await owner.patch('/me/preferences', { colorMode: 'dark' }), 'preferences');
    S.warehouse = ok(await owner.post('/locations', { name: 'Warehouse', code: 'wh1', type: 'warehouse' }), 'create location');
    ok(await owner.patch(`/locations/${S.warehouse.id}`, { address: 'Street 2004' }), 'patch location');
    S.locations = ok(await owner.get('/locations'), 'list locations');
    ok(await owner.post('/organizations', { businessName: 'Second Shop' }), 'another business');
  });

  it('users, roles, permissions', async () => {
    ok(await owner.get('/permissions'), 'permissions');
    const { memberId } = await createStaff(ctx, owner, ['cashier']);
    const member = { id: memberId };
    const roles = (await owner.get('/roles')).body.data;
    ok(await owner.patch(`/users/${member.id}`, { name: 'Renamed Cashier', roleIds: [roles.find((r: any) => r.templateKey === 'viewer').id] }), 'update user');
    ok(await owner.post(`/users/${member.id}/deactivate`, {}), 'deactivate');
    ok(await owner.post(`/users/${member.id}/activate`, {}), 'activate');
    ok(await owner.post(`/users/${member.id}/reset-password`, { temporaryPassword: 'another-temp-pass-1' }), 'reset password');
    ok(await owner.get(`/users/${member.id}/activity`), 'activity');
    const role = ok(await owner.post('/roles', { name: 'Auditor', permissions: ['audit.view'] }), 'create role');
    ok(await owner.put(`/roles/${role.id}`, { name: 'Auditor', description: 'Read-only audit', permissions: ['audit.view', 'dashboard.view'] }), 'update role');
    ok(await owner.delete(`/roles/${role.id}`), 'delete role');
  });

  it('catalog, stock documents, sales, reports, notifications', async () => {
    const cat = ok(await owner.post('/categories', { name: 'Drinks' }), 'category');
    ok(await owner.patch(`/categories/${cat.id}`, { description: 'Hot and cold' }), 'patch category');
    const unit = ok(await owner.post('/units', { code: 'CUP', name: 'Cup', allowFraction: false }), 'unit');
    ok(await owner.patch(`/units/${unit.id}`, { name: 'Cup (12oz)' }), 'patch unit');
    ok(await owner.get('/units'), 'units');
    ok(await owner.patch('/organization/settings', { lowStockNotifications: true }), 'enable low-stock alerts');
    S.product = ok(await owner.post('/products', { name: 'Iced tea', sku: 'TEA', sellingPrice: '5000', categoryId: cat.id, initialStock: '30', minStock: '28' }), 'product');
    ok(await owner.patch(`/products/${S.product.id}`, { sellingPrice: '5500' }), 'patch product');
    ok(await owner.post(`/products/${S.product.id}/deactivate`, {}), 'deactivate product');
    ok(await owner.post(`/products/${S.product.id}/activate`, {}), 'activate product');
    expect((await owner.request('GET', '/products/export')).status).toBe(200);
    const op = ok(await owner.post('/stock/operations', { type: 'receipt', reason: 'delivery', lines: [{ productId: S.product.id, quantity: '5' }] }), 'stock op');
    ok(await owner.get(`/stock/operations/${op.id}`), 'get stock op');
    const main = S.locations.find((l: any) => l.isDefault);
    ok(await owner.post('/stock/transfers', { fromLocationId: main.id, toLocationId: S.warehouse.id, lines: [{ productId: S.product.id, quantity: '2' }] }), 'transfer');
    ok(await owner.get('/stock/transfers'), 'transfers');
    const count = ok(await owner.post('/stock/counts', {}), 'count');
    ok(await owner.get('/stock/counts'), 'counts');
    ok(await owner.get(`/stock/counts/${count.id}`), 'count detail');
    ok(await owner.post(`/stock/counts/${count.id}/cancel`, {}), 'cancel count');
    ok(await owner.post('/sales', { lines: [{ productId: S.product.id, quantity: '8' }], payments: [{ method: 'cash', amount: '44000' }] }), 'sale');
    ok(await owner.get('/sales/today'), 'sales today');
    for (const r of ['/reports/sales/cashiers', '/reports/sales/payments', '/reports/inventory/movements', '/reports/products', '/reports/categories']) ok(await owner.get(r), r);
    const notes = ok(await owner.get('/notifications'), 'notifications');
    expect(notes.length).toBeGreaterThan(0); // the sale crossed the minimum stock
    ok(await owner.post(`/notifications/${notes[0].id}/read`, {}), 'read');
    ok(await owner.post('/notifications/read-all', {}), 'read all');
    const rate = ok(await owner.post('/exchange-rates', { fromCurrency: 'USD', toCurrency: 'KHR', rate: '4100', rateDate: today() }), 'rate');
    ok(await owner.get('/exchange-rates'), 'rates');
    ok(await owner.get('/exchange-rates/current?from=USD'), 'current rate');
    ok(await owner.delete(`/exchange-rates/${rate.id}`), 'delete rate');
    ok(await owner.post('/subscription/requests', { planCode: 'business', note: 'Please activate yearly' }), 'activation request');
  });
});

describe('partial updates', () => {
  it('PATCH changes only the fields sent (no silent reset to defaults)', async () => {
    const w = ok(await owner.post('/locations', { name: 'Cold store', code: 'cold', type: 'warehouse' }), 'location');
    ok(await owner.patch(`/locations/${w.id}`, { active: false }), 'deactivate');
    const loc = ok(await owner.patch(`/locations/${w.id}`, { address: 'Street 271' }), 'address only');
    expect(loc).toMatchObject({ type: 'warehouse', active: false, address: 'Street 271' });
    const sup = ok(await owner.post('/finance/suppliers', { name: 'Terms Co', paymentTermsDays: 45 }), 'supplier');
    expect(ok(await owner.patch(`/finance/suppliers/${sup.id}`, { phone: '012 000 000' }), 'phone only')).toMatchObject({ paymentTermsDays: 45 });
    const unit = ok(await owner.post('/units', { code: 'KG2', name: 'Kilo', allowFraction: true }), 'unit');
    expect(ok(await owner.patch(`/units/${unit.id}`, { name: 'Kilogram' }), 'rename unit')).toMatchObject({ allowFraction: true });
    const prod = ok(await owner.post('/products', { name: 'Min test', sku: 'MINTEST', sellingPrice: '100', minStock: '7' }), 'product');
    expect(ok(await owner.patch(`/products/${prod.id}`, { sellingPrice: '120' }), 'price only')).toMatchObject({ minStock: '7.000000' });
  });
});

describe('API coverage: finance and payroll', () => {
  it('chart of accounts, tax codes, suppliers, purchases', async () => {
    const accounts = (await owner.get('/finance/accounts')).body.data;
    S.acc = (code: string) => accounts.find((a: any) => a.code === code).id;
    S.meals = ok(await owner.post('/finance/accounts', { code: '6950', name: 'Staff meals', accountType: 'expense', parentId: accounts.find((a: any) => a.code === '6000')?.id ?? null }), 'account');
    ok(await owner.patch(`/finance/accounts/${S.meals.id}`, { description: 'Meals provided to staff' }), 'patch account');
    ok(await owner.put('/finance/account-mappings', { mappings: { cash_on_hand: S.acc('1110') } }), 'mappings');
    const code = ok(await owner.post('/finance/tax/codes', { code: 'VAT-SP', name: 'Special VAT', treatment: 'standard', rate: '10', effectiveFrom: '2020-01-01' }), 'tax code');
    ok(await owner.post(`/finance/tax/codes/${code.id}/rates`, { rate: '12', effectiveFrom: '2030-01-01', legalReference: 'Hypothetical change' }), 'tax rate');
    const supplier = ok(await owner.post('/finance/suppliers', { name: 'Leaf Co' }), 'supplier');
    ok(await owner.get(`/finance/suppliers/${supplier.id}`), 'supplier detail');
    ok(await owner.patch(`/finance/suppliers/${supplier.id}`, { phone: '099 000 111' }), 'patch supplier');
    const p = ok(await owner.post('/finance/purchases', { supplierId: supplier.id, purchaseDate: today(), lines: [{ productId: S.product.id, quantity: '10', unitCost: '2000' }] }), 'purchase');
    ok(await owner.put(`/finance/purchases/${p.id}`, { supplierId: supplier.id, purchaseDate: today(), lines: [{ productId: S.product.id, quantity: '12', unitCost: '2000' }] }), 'update purchase');
    ok(await owner.post(`/finance/purchases/${p.id}/cancel`, {}), 'cancel purchase');
    const p2 = ok(await owner.post('/finance/purchases', { supplierId: supplier.id, purchaseDate: today(), lines: [{ productId: S.product.id, quantity: '10', unitCost: '2100' }] }), 'purchase 2');
    ok(await owner.post(`/finance/purchases/${p2.id}/post`, { receive: 'all' }), 'post purchase');
    ok(await owner.get(`/finance/products/${S.product.id}/purchase-history`), 'price history');
  });

  it('cash, expenses, customers, opening balances, reports', async () => {
    const cash = (await owner.get('/finance/cash-accounts')).body.data.find((a: any) => a.accountKind === 'cash');
    ok(await owner.patch(`/finance/cash-accounts/${cash.id}`, { name: 'Front till' }), 'patch cash account');
    ok(await owner.get(`/finance/cash-accounts/${cash.id}/transactions`), 'transactions');
    ok(await owner.get(`/finance/cash-accounts/${cash.id}/reconciliations`), 'reconciliations');
    const session = ok(await owner.post('/finance/cash-sessions', { openingFloat: '100000' }), 'session');
    ok(await owner.get('/finance/cash-sessions'), 'sessions');
    ok(await owner.get(`/finance/cash-sessions/${session.id}`), 'session detail');
    const cat = ok(await owner.post('/finance/expense-categories', { name: 'Staff meals', accountId: S.meals.id, active: true }), 'expense category');
    ok(await owner.patch(`/finance/expense-categories/${cat.id}`, { name: 'Staff meals', accountId: S.meals.id, active: true, description: 'Lunch' }), 'patch expense category');
    const e = ok(await owner.post('/finance/expenses', { categoryId: cat.id, expenseDate: today(), description: 'Lunch', amount: '60000' }), 'expense');
    ok(await owner.put(`/finance/expenses/${e.id}`, { categoryId: cat.id, expenseDate: today(), description: 'Team lunch', amount: '65000' }), 'update expense');
    const rec = ok(await owner.post('/finance/recurring-expenses', { name: 'Internet', categoryId: cat.id, amount: '120000', frequency: 'monthly', startDate: today() }), 'recurring');
    ok(await owner.put(`/finance/recurring-expenses/${rec.id}`, { name: 'Internet (fibre)', categoryId: cat.id, amount: '150000', frequency: 'monthly', startDate: today() }), 'update recurring');
    ok(await owner.get('/finance/recurring-expenses'), 'recurring list');
    const customer = ok(await owner.post('/finance/customers', { name: 'Hotel Riverside', paymentTermsDays: 30 }), 'customer');
    ok(await owner.patch(`/finance/customers/${customer.id}`, { name: 'Hotel Riverside', phone: '023 111 222', paymentTermsDays: 30 }), 'patch customer');
    ok(await owner.get('/finance/customers'), 'customers');
    const sale = ok(await owner.post('/sales', { customerId: customer.id, lines: [{ productId: S.product.id, quantity: '2' }], payments: [{ method: 'credit', amount: '11000' }] }), 'credit sale');
    ok(await owner.post('/finance/customer-payments', { saleId: sale.id, paymentDate: today(), cashAccountId: cash.id, amount: '5000' }), 'customer payment');
    ok(await owner.get(`/finance/customers/${customer.id}`), 'statement');
    ok(await owner.get('/finance/opening-balances'), 'opening balances');
    for (const r of ['receivables-aging', 'payables-aging', 'product-profitability', 'purchases']) ok(await owner.get(`/finance/reports/${r}`), r);
  });

  it('payroll setup and cancelled run', async () => {
    const emp = ok(await owner.post('/payroll/employees', { employeeCode: 'C1', firstName: 'Vanna', lastName: 'Chan', hireDate: '2025-01-01', taxResidency: 'resident', compensation: { salaryType: 'monthly', amount: '1800000', currency: 'KHR', effectiveFrom: '2025-01-01' } }), 'employee');
    ok(await owner.patch(`/payroll/employees/${emp.id}`, { position: 'Barista' }), 'patch employee');
    ok(await owner.post(`/payroll/employees/${emp.id}/compensation`, { salaryType: 'monthly', amount: '2000000', currency: 'KHR', effectiveFrom: today() }), 'raise');
    const comp = ok(await owner.post('/payroll/components', { code: 'BONUS-Q', name: 'Quarterly bonus', componentType: 'earning', category: 'bonus' }), 'component');
    ok(await owner.put(`/payroll/components/${comp.id}`, { code: 'BONUS-Q', name: 'Quarterly performance bonus', componentType: 'earning', category: 'bonus' }), 'update component');
    const run = ok(await owner.post('/payroll/runs', { name: 'Draft run', periodStart: `${today().slice(0, 7)}-01`, periodEnd: today(), paymentDate: today() }), 'run');
    ok(await owner.post(`/payroll/runs/${run.id}/cancel`, {}), 'cancel run');
  });
});

describe('API coverage: platform administration', () => {
  it('organizations, overrides, plans, modules, requests', async () => {
    ok(await admin.get('/platform/organizations'), 'orgs');
    ok(await admin.post(`/platform/organizations/${owner.orgId}/status`, { status: 'suspended', reason: 'Billing check' }), 'suspend');
    ok(await admin.post(`/platform/organizations/${owner.orgId}/status`, { status: 'active', reason: 'Resolved' }), 'reactivate');
    ok(await admin.put(`/platform/organizations/${owner.orgId}/overrides`, { featureCode: 'payroll.core', mode: 'revoke', reason: 'Pilot excluded' }), 'override');
    const detail = ok(await admin.get(`/platform/organizations/${owner.orgId}`), 'org detail');
    ok(await admin.delete(`/platform/organizations/${owner.orgId}/overrides/${detail.overrides[0].id}`), 'remove override');
    const plans = ok(await admin.get('/platform/plans'), 'plans');
    ok(await admin.post('/platform/plans', { code: 'pos_plus', name: 'POS Plus', features: [], limits: { 'users.max': 10 }, prices: [] }), 'create plan');
    const free = plans.find((p: any) => p.code === 'free');
    ok(await admin.put('/platform/plans/pos_plus', { code: 'pos_plus', name: 'POS Plus', description: 'More users', isPublic: false, features: (free.features ?? []).map((f: any) => f.code ?? f), limits: { 'users.max': 15 }, prices: [] }), 'update plan');
    const modules = ok(await admin.get('/platform/modules'), 'modules');
    ok(await admin.patch(`/platform/modules/${modules[0].code}`, { sortOrder: modules[0].sortOrder ?? 0 }), 'module');
    const requests = ok(await admin.get('/platform/requests'), 'requests');
    ok(await admin.post(`/platform/requests/${requests[0].r.id}/resolve`, { status: 'fulfilled' }), 'resolve request');
  });

  it('approving a request activates the requested plan in one step', async () => {
    ok(await owner.post('/subscription/requests', { planCode: 'payroll', note: 'Paid by bank transfer' }), 'payroll request');
    const open = (ok(await admin.get('/platform/requests'), 'requests') as any[]).find((x) => x.planCode === 'payroll' && x.r.status === 'open');
    expect(open, 'open payroll request').toBeTruthy();
    // Business members cannot approve their own request.
    expect((await owner.post(`/platform/requests/${open.r.id}/approve`, { periodMonths: 1 })).status).toBe(403);
    const res = ok(await admin.post(`/platform/requests/${open.r.id}/approve`, { periodMonths: 12, note: 'INV-2026-001' }), 'approve');
    expect(res.request.status).toBe('fulfilled');
    expect(res.subscription.status).toBe('active');
    const mine = ok(await owner.get('/subscription'), 'owner subscription');
    expect(mine.entitlements.subscriptions.find((s: any) => s.planCode === 'payroll')?.status).toBe('active');
    expect(mine.requests.find((r: any) => r.id === open.r.id)?.status).toBe('fulfilled');
    // A second approval must not extend the subscription again.
    expect((await admin.post(`/platform/requests/${open.r.id}/approve`, { periodMonths: 12 })).status).toBe(404);
  });
});
