/** Item options (Advanced POS): size, sugar, toppings with their own prices (docs/plans/item-options.md). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type Client, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const ok = (r: { status: number; body: any }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.data;
};
const errorOf = (r: { status: number; body: any }, status = 422) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.error.message as string;
};
const cash = (amount: string) => [{ method: 'cash', amount }];

describe('item options', () => {
  let owner: Client;
  let cashier: Client;
  let latte: any;
  let tea: any;
  let drinks: any;
  let size: any;
  let toppings: any;
  const opt = (g: any, name: string) => g.options.find((o: any) => o.name === name).id;

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    drinks = ok(await owner.post('/categories', { name: 'Drinks' }), 201);
    const tea_ = ok(await owner.post('/categories', { name: 'Tea', parentId: drinks.id }), 201);
    latte = ok(await owner.post('/products', { name: 'Iced latte', sku: 'LAT-1', sellingPrice: '8000', initialStock: '100', categoryId: drinks.id }), 201);
    tea = ok(await owner.post('/products', { name: 'Milk tea', sku: 'TEA-1', sellingPrice: '6000', initialStock: '100', categoryId: tea_.id }), 201);
  });

  it('is part of the Advanced POS add-on', async () => {
    expect((await owner.get('/option-groups')).status).toBe(402);
    expect((await owner.post('/option-groups', { name: 'Size', options: [{ name: 'Small' }] })).status).toBe(402);
    // Without the add-on a sale cannot carry options or item notes.
    expect((await owner.post('/sales', { lines: [{ productId: latte.id, quantity: '1', note: 'less ice' }], payments: cash('8000') })).status).toBe(402);
    ok(await owner.post('/subscription/trials', { planCode: 'pos_advanced' }), 201);
  });

  it('sets up option groups with their rules', async () => {
    size = ok(await owner.post('/option-groups', { name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Small', priceDelta: '-1000' }, { name: 'Medium', isDefault: true }, { name: 'Large', priceDelta: '2000' }] }), 201);
    toppings = ok(await owner.post('/option-groups', { name: 'Toppings', minSelect: 0, maxSelect: 2, options: [{ name: 'Pearls', priceDelta: '1500' }, { name: 'Jelly', priceDelta: '1500' }, { name: 'Cheese foam', priceDelta: '3000' }] }), 201);
    expect(size).toMatchObject({ name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Small', priceDelta: '-1000.0000' }, { name: 'Medium', isDefault: true }, { name: 'Large' }] });
    // Rules: a duplicate name, a minimum above the maximum, two defaults where one is allowed.
    expect((await owner.post('/option-groups', { name: 'size', options: [{ name: 'X' }] })).status).toBe(409);
    errorOf(await owner.post('/option-groups', { name: 'Ice', minSelect: 2, maxSelect: 1, options: [{ name: 'Less' }, { name: 'None' }] }));
    errorOf(await owner.post('/option-groups', { name: 'Sugar', minSelect: 1, maxSelect: 1, options: [{ name: '0%', isDefault: true }, { name: '50%', isDefault: true }] }));
    // A cashier cannot change options.
    expect((await cashier.post('/option-groups', { name: 'Ice', options: [{ name: 'Less' }] })).status).toBe(403);
  });

  it('offers groups on a product, or on every product in a category', async () => {
    ok(await owner.put(`/products/${latte.id}/option-groups`, { groupIds: [size.id] }));
    // Toppings for all drinks, sub-categories included; Size stays first on the latte.
    expect(ok(await owner.post(`/option-groups/${toppings.id}/attach`, { categoryId: drinks.id }))).toEqual({ added: 2 });
    expect(ok(await owner.get(`/products/${latte.id}/option-groups`)).map((g: any) => g.name)).toEqual(['Size', 'Toppings']);
    expect(ok(await owner.get(`/products/${tea.id}/option-groups`)).map((g: any) => g.name)).toEqual(['Toppings']);
    const till = ok(await cashier.get('/option-groups/till'));
    expect(till.byProduct).toEqual({ [latte.id]: [size.id, toppings.id], [tea.id]: [toppings.id] });
    expect(till.groups.map((g: any) => g.options.length)).toEqual([3, 3]);
    const list = ok(await owner.get('/option-groups'));
    expect(list.map((g: any) => [g.name, g.productCount])).toEqual([['Size', 1], ['Toppings', 2]]);
  });

  it('prices the whole item with its options; promotions and discounts apply to all of it', async () => {
    const large = opt(size, 'Large');
    const pearls = opt(toppings, 'Pearls');
    const q = ok(await cashier.post('/sales/quote', { lines: [{ productId: latte.id, quantity: '2', options: [large, pearls] }, { productId: latte.id, quantity: '1', options: [opt(size, 'Small')] }] }));
    // 8,000 + 2,000 + 1,500 = 11,500 each; Small 7,000.
    expect(q.lines.map((l: any) => [l.unitPrice, l.optionsTotal])).toEqual([['11500.0000', '3500.0000'], ['7000.0000', '-1000.0000']]);
    expect(q.lines[0].options.map((o: any) => `${o.groupName}: ${o.optionName}`)).toEqual(['Size: Large', 'Toppings: Pearls']);
    expect(q.total).toBe('30000.0000');

    const promo = ok(await owner.post('/promotions', { name: 'Latte week', discountType: 'percent', discountValue: '10', productIds: [latte.id] }), 201);
    const p = ok(await cashier.post('/sales/quote', { lines: [{ productId: latte.id, quantity: '1', options: [large, pearls] }] }));
    expect(p.total).toBe('10350.0000'); // 10% of 11,500
    ok(await owner.post(`/promotions/${promo.id}/status`, { status: 'archived' }));
  });

  it('refuses choices the product does not allow', async () => {
    const line = (options: string[]) => ({ lines: [{ productId: latte.id, quantity: '1', options }] });
    expect(errorOf(await cashier.post('/sales/quote', line([])))).toContain('Choose a size for "Iced latte"');
    expect(errorOf(await cashier.post('/sales/quote', line([opt(size, 'Small'), opt(size, 'Large')])))).toContain('at most 1 size');
    expect(errorOf(await cashier.post('/sales/quote', line([opt(size, 'Small'), opt(toppings, 'Pearls'), opt(toppings, 'Jelly'), opt(toppings, 'Cheese foam')])))).toContain('at most 2 toppings');
    // Size is not offered on the milk tea.
    expect(errorOf(await cashier.post('/sales/quote', { lines: [{ productId: tea.id, quantity: '1', options: [opt(size, 'Large')] }] }))).toContain('not offered');
  });

  it('records the options and the item note on the sale, as sold', async () => {
    const large = opt(size, 'Large');
    const sale = ok(await cashier.post('/sales', { lines: [{ productId: latte.id, quantity: '1', options: [large, opt(toppings, 'Cheese foam')], note: 'Less ice' }, { productId: tea.id, quantity: '1' }], payments: cash('19000') }), 201);
    expect(sale.total).toBe('19000.0000');
    expect(sale.lines[0]).toMatchObject({ unitPrice: '13000.0000', optionsTotal: '5000.0000', note: 'Less ice', options: [{ groupName: 'Size', optionName: 'Large', priceDelta: '2000.0000' }, { groupName: 'Toppings', optionName: 'Cheese foam', priceDelta: '3000.0000' }] });
    expect(sale.lines[1]).toMatchObject({ optionsTotal: '0.0000', note: null, options: [] });

    // Renaming an option later does not change the sale.
    ok(await owner.put(`/option-groups/${size.id}`, { name: 'Size', minSelect: 1, maxSelect: 1, options: size.options.map((o: any) => ({ ...o, name: o.name === 'Large' ? 'Grande' : o.name })) }));
    const again = ok(await owner.get(`/sales/${sale.id}`));
    expect(again.lines[0].options[0].optionName).toBe('Large');
    const receipt = ok(await owner.get(`/sales/${sale.id}/receipt`));
    expect(receipt.sale.lines[0]).toMatchObject({ note: 'Less ice', options: [expect.objectContaining({ optionName: 'Large' }), expect.objectContaining({ optionName: 'Cheese foam' })] });

    // Refund the latte: the line comes back with its options; the options report counts what was kept.
    ok(await owner.post(`/sales/${sale.id}/refunds`, { reason: 'Spilled', lines: [{ saleLineId: sale.lines[0].id, quantity: '1' }] }), 201);
    const report = ok(await owner.get('/reports/sales/options'));
    expect(report.find((r: any) => r.option_name === 'Large')).toMatchObject({ quantity_sold: '0.000000' });
  });

  it('reports how often each option was chosen and what it added', async () => {
    ok(await cashier.post('/sales', { lines: [{ productId: tea.id, quantity: '3', options: [opt(toppings, 'Pearls')] }], payments: cash('22500') }), 201);
    const rows = ok(await owner.get('/reports/sales/options'));
    expect(rows.find((r: any) => r.option_name === 'Pearls')).toMatchObject({ group_name: 'Toppings', transactions: 1 });
    expect(Number(rows.find((r: any) => r.option_name === 'Pearls').quantity_sold)).toBe(3);
    expect(Number(rows.find((r: any) => r.option_name === 'Pearls').amount_added)).toBe(4500);
  });

  it('an option taken out of use cannot be sold; deleting a group keeps past sales', async () => {
    const current = ok(await owner.get('/option-groups')).find((g: any) => g.name === 'Toppings');
    ok(await owner.put(`/option-groups/${toppings.id}`, { name: 'Toppings', minSelect: 0, maxSelect: 2, options: current.options.map((o: any) => ({ ...o, active: o.name !== 'Jelly' })) }));
    expect(errorOf(await cashier.post('/sales/quote', { lines: [{ productId: tea.id, quantity: '1', options: [opt(toppings, 'Jelly')] }] }))).toContain('no longer available');
    ok(await owner.delete(`/option-groups/${toppings.id}`));
    expect(ok(await owner.get(`/products/${tea.id}/option-groups`))).toEqual([]);
    const sales = ok(await owner.get('/sales', { pageSize: 10 } as never));
    const withPearls = ok(await owner.get(`/sales/${sales[0].id}`));
    expect(withPearls.lines[0].options).toEqual([expect.objectContaining({ optionName: 'Pearls', optionId: null })]);
  });

  it('works offline: the snapshot carries the options, and a changed option price is kept and flagged', async () => {
    const snap = ok(await cashier.get('/sales/offline-snapshot'));
    expect(snap.optionGroups.map((g: any) => g.name)).toEqual(['Size']);
    expect(snap.products.find((p: any) => p.id === latte.id).optionGroupIds).toEqual([size.id]);
    // The till sold a Large at 10,000 (+2,000); the Large has since gone up to +2,500.
    const current = ok(await owner.get('/option-groups')).find((g: any) => g.name === 'Size');
    ok(await owner.put(`/option-groups/${size.id}`, { name: 'Size', minSelect: 1, maxSelect: 1, options: current.options.map((o: any) => ({ ...o, priceDelta: o.name === 'Grande' ? '2500' : o.priceDelta })) }));
    const sale = ok(
      await cashier.post(
        '/sales',
        { lines: [{ productId: latte.id, quantity: '1', unitPrice: '10000', options: [opt(size, 'Large')] }], payments: cash('10000'), offline: { ref: 'OFF-OPT-1', soldAt: new Date(Date.now() - 600_000).toISOString(), chargedTotal: '10000' } },
        { 'Idempotency-Key': crypto.randomUUID() },
      ),
      201,
    );
    expect(sale).toMatchObject({ total: '10000.0000', offlineFlags: ['price_changed'] });
    expect(sale.lines[0].options).toEqual([expect.objectContaining({ optionName: 'Grande', priceDelta: '2500.0000' })]);
  });

  it('a product with options sells at its own price once the add-on ends', async () => {
    const plain = await ctx.registerBusiness();
    const admin = await ctx.registerBusiness({ email: `options-admin-${Date.now()}@example.com` });
    await ctx.makePlatformAdmin((await admin.get('/me')).body.data.user.email);
    const sub = ok(await admin.post(`/platform/organizations/${plain.orgId}/subscriptions`, { planCode: 'pos_advanced', status: 'active', periodMonths: 1 }), 201);
    const item = ok(await plain.post('/products', { name: 'Coffee', sku: 'C-1', sellingPrice: '5000', initialStock: '10' }), 201);
    const g = ok(await plain.post('/option-groups', { name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Small' }, { name: 'Large', priceDelta: '1000' }] }), 201);
    ok(await plain.put(`/products/${item.id}/option-groups`, { groupIds: [g.id] }));
    expect((await plain.post('/sales/quote', { lines: [{ productId: item.id, quantity: '1' }] })).status).toBe(422);
    ok(await admin.patch(`/platform/organizations/${plain.orgId}/subscriptions/${sub.id}`, { status: 'expired', note: 'Not renewed' }));
    // The till keeps working: the product sells at its own price, without the choice.
    expect(ok(await plain.post('/sales/quote', { lines: [{ productId: item.id, quantity: '1' }] })).total).toBe('5000.0000');
  });
});
