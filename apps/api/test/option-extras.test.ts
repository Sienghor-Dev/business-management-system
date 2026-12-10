/** Item-option extras (Pro): promotions on options ("free topping") and tax by option (docs/plans/option-extras.md). */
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

describe('item-option extras', () => {
  let owner: Client;
  let cashier: Client;
  let tea: any;
  let toppings: any;
  let serve: any;
  let wrap: any;
  let takeAwayCode: any;
  const opt = (g: any, name: string) => g.options.find((o: any) => o.name === name).id;

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    const vat10 = ok(await owner.get('/finance/tax')).codes.find((c: any) => c.code === 'VAT10');
    ok(await owner.put('/finance/tax/profile', { taxpayerClass: 'small', vatRegistered: true, vatNumber: 'K001-900000002', pricesIncludeTax: false, defaultSalesTaxCodeId: vat10.id }));
    ok(await owner.post('/finance/tax/codes', { code: 'TAKEAWAY', name: 'Take away', treatment: 'zero_rated', appliesTo: 'sales', rate: '0' }), 201);
    takeAwayCode = ok(await owner.get('/finance/tax')).codes.find((c: any) => c.code === 'TAKEAWAY');
    tea = ok(await owner.post('/products', { name: 'Bubble tea', sku: 'TEA', sellingPrice: '9000', productType: 'service' }), 201);
    toppings = ok(await owner.post('/option-groups', { name: 'Toppings', minSelect: 0, maxSelect: 2, options: [{ name: 'Pearls', priceDelta: '1500' }, { name: 'Jelly', priceDelta: '1500' }] }), 201);
    serve = ok(await owner.post('/option-groups', { name: 'Serve', minSelect: 1, maxSelect: 1, options: [{ name: 'Dine in', isDefault: true }, { name: 'Take away', taxCodeId: takeAwayCode.id }] }), 201);
    wrap = ok(await owner.post('/option-groups', { name: 'Wrap', minSelect: 0, maxSelect: 1, options: [{ name: 'Gift box', priceDelta: '2000', taxCodeId: vat10.id }] }), 201);
    ok(await owner.put(`/products/${tea.id}/option-groups`, { groupIds: [toppings.id, serve.id, wrap.id] }));
  });

  it('an option can tax the item with another code', async () => {
    expect(serve.options.map((o: any) => o.taxCodeId)).toEqual([null, takeAwayCode.id]);
    const line = (options: string[]) => ({ productId: tea.id, quantity: '1', options });
    // Dine in: VAT 10%. Take away: the zero-rated code, for the whole item.
    const dineIn = ok(await cashier.post('/sales/quote', { lines: [line([opt(serve, 'Dine in')])] }));
    expect(dineIn.lines[0]).toMatchObject({ netAmount: '9000.0000', taxAmount: '900.0000' });
    const takeAway = ok(await cashier.post('/sales/quote', { lines: [line([opt(serve, 'Take away'), opt(toppings, 'Pearls')])] }));
    expect(takeAway.lines[0]).toMatchObject({ netAmount: '10500.0000', taxAmount: '0.0000' });
    expect(takeAway.total).toBe('10500.0000');
    // Two chosen options with different taxes: refused.
    expect(errorOf(await cashier.post('/sales/quote', { lines: [line([opt(serve, 'Take away'), opt(wrap, 'Gift box')])] }))).toMatch(/set different taxes/);
    // The sale keeps the code, so VAT reports and postings see a zero-rated sale.
    const sale = ok(await cashier.post('/sales', { lines: [line([opt(serve, 'Take away')])], payments: [{ method: 'cash', amount: '9000' }] }), 201);
    const journals = ok(await owner.get('/finance/journals?sourceType=sale'));
    const entry = ok(await owner.get(`/finance/journals/${journals[0].id}`));
    expect(entry.lines.find((l: any) => l.accountCode === '2210')).toBeUndefined();
    expect(sale.taxTotal).toBe('0.0000');
    // A tax code of another business, or none at all, is refused on an option.
    expect((await owner.put(`/option-groups/${serve.id}`, { name: 'Serve', minSelect: 1, maxSelect: 1, options: [{ id: opt(serve, 'Dine in'), name: 'Dine in' }, { name: 'Take away', taxCodeId: '00000000-0000-4000-8000-000000000000' }] })).status).toBe(404);
  });

  it('a promotion can take its discount off chosen options ("free pearls")', async () => {
    const pearls = opt(toppings, 'Pearls');
    const promo = ok(await owner.post('/promotions', { name: 'Free pearls', discountType: 'percent', discountValue: '100', appliesTo: 'options', optionIds: [pearls] }), 201);
    expect(promo.targets).toEqual([expect.objectContaining({ optionId: pearls, optionName: 'Pearls', optionGroupName: 'Toppings' })]);
    expect(errorOf(await owner.post('/promotions', { name: 'None', discountType: 'percent', discountValue: '10', appliesTo: 'options', optionIds: [] }))).toBeTruthy();
    // 2 × (9,000 + 1,500 pearls + 1,500 jelly): pearls free on both, jelly paid.
    const q = ok(await cashier.post('/sales/quote', { lines: [{ productId: tea.id, quantity: '2', options: [opt(serve, 'Dine in'), pearls, opt(toppings, 'Jelly')] }] }));
    expect(q.lines[0]).toMatchObject({ promotionName: 'Free pearls', promotionDiscount: '3000.0000', netAmount: '21000.0000' });
    // Without pearls the promotion does not apply.
    const plain = ok(await cashier.post('/sales/quote', { lines: [{ productId: tea.id, quantity: '1', options: [opt(serve, 'Dine in')] }] }));
    expect(plain.lines[0].promotionId).toBeNull();
    // The offline catalogue carries the option targets and each option's tax.
    const snap = ok(await cashier.get('/sales/offline-snapshot'));
    expect(snap.promotions.find((p: any) => p.name === 'Free pearls').optionIds).toEqual([pearls]);
    const serveGroup = snap.optionGroups.find((g: any) => g.name === 'Serve');
    expect(serveGroup.options.map((o: any) => [o.name, o.taxRate])).toEqual([['Dine in', null], ['Take away', '0.000000']]);
  });

  it('promotions on options need item options (Pro)', async () => {
    const free = await ctx.registerBusiness();
    const r = await free.post('/promotions', { name: 'Free topping', discountType: 'percent', discountValue: '100', appliesTo: 'options', optionIds: ['00000000-0000-4000-8000-000000000000'] });
    expect(r.status).toBe(402);
  });
});
