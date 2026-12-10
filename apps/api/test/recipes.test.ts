/** Recipes and ingredients (Pro): made-to-order items use up their ingredients (docs/plans/recipes.md). */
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

describe('recipes and ingredients', () => {
  let owner: Client;
  let cashier: Client;
  let milk: any, oat: any, coffee: any, cups: any, latte: any, bottled: any;
  let milkGroup: any, size: any;
  const opt = (g: any, name: string) => g.options.find((o: any) => o.name === name).id;
  const onHand = async (p: any) => Number(ok(await owner.get(`/products/${p.id}`)).balances.reduce((s: number, b: any) => s + Number(b.quantity), 0));

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    const ingredient = (name: string, sku: string) => owner.post('/products', { name, sku, sellingPrice: '0', forSale: false });
    milk = ok(await ingredient('Milk', 'MILK'), 201);
    oat = ok(await ingredient('Oat milk', 'OAT'), 201);
    coffee = ok(await ingredient('Coffee beans', 'BEANS'), 201);
    cups = ok(await ingredient('Cups', 'CUP'), 201);
    latte = ok(await owner.post('/products', { name: 'Latte', sku: 'LATTE', sellingPrice: '9000' }), 201);
    bottled = ok(await owner.post('/products', { name: 'Bottled water', sku: 'WATER', sellingPrice: '2000', initialStock: '5' }), 201);
  });

  it('is a Pro feature', async () => {
    expect((await owner.get(`/products/${latte.id}/recipe`)).status).toBe(402);
    expect((await owner.put(`/products/${latte.id}/recipe`, { lines: [{ ingredientId: milk.id, quantity: '0.2' }] })).status).toBe(402);
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    // Opening stock with costs (milk ៛4,000 a litre, oat milk ៛6,000, beans ៛20 a gram, cups ៛100).
    ok(await owner.post('/stock/operations', { type: 'opening', reason: 'Opening', lines: [
      { productId: milk.id, quantity: '10', unitCost: '4000' }, { productId: oat.id, quantity: '5', unitCost: '6000' },
      { productId: coffee.id, quantity: '1000', unitCost: '20' }, { productId: cups.id, quantity: '100', unitCost: '100' },
    ] }), 201);
  });

  it('keeps ingredients off the till', async () => {
    const till = (await owner.get('/products?forSale=true&pageSize=100')).body.data.map((p: any) => p.sku);
    expect(till.sort()).toEqual(['LATTE', 'WATER']);
    const supplies = (await owner.get('/products?forSale=false&pageSize=100')).body.data.map((p: any) => p.sku);
    expect(supplies.sort()).toEqual(['BEANS', 'CUP', 'MILK', 'OAT']);
  });

  it('gives a product a recipe; the product stops keeping stock of its own', async () => {
    expect(latte.trackInventory).toBe(true);
    const r = ok(await owner.put(`/products/${latte.id}/recipe`, { lines: [{ ingredientId: coffee.id, quantity: '18' }, { ingredientId: milk.id, quantity: '0.2' }, { ingredientId: cups.id, quantity: '1' }] }));
    expect(r.lines.map((l: any) => [l.name, l.quantity])).toEqual([['Coffee beans', '18'], ['Milk', '0.2'], ['Cups', '1']]);
    // 18 × 20 + 0.2 × 4,000 + 100 = 1,260 a cup.
    expect(r.cost).toBe('1260.0000');
    expect(ok(await owner.get(`/products/${latte.id}`)).trackInventory).toBe(false);
    // …and cannot start tracking again while it has a recipe.
    errorOf(await owner.patch(`/products/${latte.id}`, { trackInventory: true }));
  });

  it('refuses recipes that cannot work', async () => {
    // Itself, a product with stock, an ingredient with a recipe of its own, a variant group, a service.
    errorOf(await owner.put(`/products/${coffee.id}/recipe`, { lines: [{ ingredientId: coffee.id, quantity: '1' }] }));
    expect(errorOf(await owner.put(`/products/${bottled.id}/recipe`, { lines: [{ ingredientId: cups.id, quantity: '1' }] }))).toMatch(/has 5 in stock/);
    expect(errorOf(await owner.put(`/products/${milk.id}/recipe`, { lines: [{ ingredientId: cups.id, quantity: '1' }] }))).toMatch(/ingredient of other products/);
    const mocha = ok(await owner.post('/products', { name: 'Mocha', sku: 'MOCHA', sellingPrice: '10000' }), 201);
    expect(errorOf(await owner.put(`/products/${mocha.id}/recipe`, { lines: [{ ingredientId: latte.id, quantity: '1' }] }))).toMatch(/made from a recipe itself/);
    const delivery = ok(await owner.post('/products', { name: 'Delivery', sku: 'DELIV', sellingPrice: '1000', productType: 'service' }), 201);
    expect(errorOf(await owner.put(`/products/${mocha.id}/recipe`, { lines: [{ ingredientId: delivery.id, quantity: '1' }] }))).toMatch(/does not keep stock/);
    expect((await owner.put(`/products/${mocha.id}/recipe`, { lines: [{ ingredientId: milk.id, quantity: '0' }] })).status).toBe(422);
    // Cashiers cannot change recipes.
    expect((await cashier.put(`/products/${mocha.id}/recipe`, { lines: [{ ingredientId: milk.id, quantity: '1' }] })).status).toBe(403);
  });

  it('options add or swap ingredients', async () => {
    milkGroup = ok(await owner.post('/option-groups', { name: 'Milk', minSelect: 1, maxSelect: 1, options: [{ name: 'Dairy', isDefault: true }, { name: 'Oat', priceDelta: '1000' }] }), 201);
    size = ok(await owner.post('/option-groups', { name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Regular', isDefault: true }, { name: 'Large', priceDelta: '2000' }] }), 201);
    ok(await owner.put(`/products/${latte.id}/option-groups`, { groupIds: [size.id, milkGroup.id] }));
    ok(await owner.put(`/options/${opt(milkGroup, 'Oat')}/ingredients`, { lines: [{ ingredientId: milk.id, quantity: '-0.2' }, { ingredientId: oat.id, quantity: '0.2' }] }));
    ok(await owner.put(`/options/${opt(size, 'Large')}/ingredients`, { lines: [{ ingredientId: milk.id, quantity: '0.1' }, { ingredientId: coffee.id, quantity: '9' }] }));
    const byOption = ok(await owner.get(`/option-groups/${milkGroup.id}/ingredients`));
    expect(byOption[opt(milkGroup, 'Oat')].map((l: any) => [l.name, l.quantity])).toEqual([['Milk', '-0.2'], ['Oat milk', '0.2']]);
    expect((await owner.put(`/options/${opt(size, 'Large')}/ingredients`, { lines: [{ ingredientId: milk.id, quantity: '0' }] })).status).toBe(422);
  });

  it('a sale takes the ingredients off stock and costs the item by them', async () => {
    const before = { milk: await onHand(milk), oat: await onHand(oat), coffee: await onHand(coffee), cups: await onHand(cups) };
    // 2 large oat lattes and 1 regular dairy latte.
    const sale = ok(await cashier.post('/sales', { lines: [
      { productId: latte.id, quantity: '2', options: [opt(size, 'Large'), opt(milkGroup, 'Oat')] },
      { productId: latte.id, quantity: '1', options: [opt(size, 'Regular'), opt(milkGroup, 'Dairy')] },
    ], payments: cash('33000') }), 201);
    // Large oat: milk 0.2 − 0.2 + 0.1 = 0.1, oat 0.2, beans 27, 1 cup (each, × 2). Regular dairy: milk 0.2, beans 18, 1 cup.
    expect(await onHand(milk)).toBeCloseTo(before.milk - 0.4, 6);
    expect(await onHand(oat)).toBeCloseTo(before.oat - 0.4, 6);
    expect(await onHand(coffee)).toBe(before.coffee - 72);
    expect(await onHand(cups)).toBe(before.cups - 3);
    const detail = ok(await owner.get(`/sales/${sale.id}`));
    // Large oat × 2: 0.2 × 4,000 + 0.4 × 6,000 + 54 × 20 + 2 × 100 = 4,480. Regular: 1,260.
    expect(detail.lines.map((l: any) => l.costTotal)).toEqual(['4480.0000', '1260.0000']);
    expect(detail.lines[0].ingredients.map((i: any) => [i.name, Number(i.quantity)])).toEqual([['Coffee beans', 54], ['Cups', 2], ['Milk', 0.2], ['Oat milk', 0.4]]);
    // A cashier sees what was used, not what it cost; receipts show neither.
    const seen = ok(await cashier.get(`/sales/${sale.id}`));
    expect(seen.lines[0].ingredients[0].costTotal).toBeUndefined();
    expect(ok(await cashier.get(`/sales/${sale.id}/receipt`)).sale.lines[0].ingredients).toBeUndefined();
    // The stock history says which item used them.
    const moves = (await owner.get(`/stock/movements?productId=${oat.id}`)).body.data;
    expect(moves[0]).toMatchObject({ type: 'sale', reason: `Sale ${sale.saleNo}: Latte` });

    // Refunding one large oat latte with restock puts back half of that line's ingredients at their cost.
    const line = detail.lines[0];
    ok(await owner.post(`/sales/${sale.id}/refunds`, { reason: 'Spilled before serving', restock: true, method: 'cash', lines: [{ saleLineId: line.id, quantity: '1' }] }), 201);
    expect(await onHand(oat)).toBeCloseTo(before.oat - 0.2, 6);
    expect(await onHand(coffee)).toBe(before.coffee - 45);
    // Refunding the other without restock leaves the ingredients used.
    ok(await owner.post(`/sales/${sale.id}/refunds`, { reason: 'Customer left', restock: false, method: 'cash', lines: [{ saleLineId: line.id, quantity: '1' }] }), 201);
    expect(await onHand(oat)).toBeCloseTo(before.oat - 0.2, 6);
  });

  it('a void puts every ingredient back at the cost it left at', async () => {
    const value = async (p: any) => (await owner.get(`/products/${p.id}`)).body.data.balances[0].totalValue;
    const before = { milk: await value(milk), coffee: await value(coffee), qty: await onHand(coffee) };
    const sale = ok(await cashier.post('/sales', { lines: [{ productId: latte.id, quantity: '3', options: [opt(size, 'Large'), opt(milkGroup, 'Dairy')] }], payments: cash('33000') }), 201);
    expect(await onHand(coffee)).toBe(before.qty - 81);
    ok(await owner.post(`/sales/${sale.id}/void`, { reason: 'Wrong order' }));
    expect(await onHand(coffee)).toBe(before.qty);
    expect(await value(milk)).toBe(before.milk);
    expect(await value(coffee)).toBe(before.coffee);
  });

  it('refuses a sale when an ingredient runs out, naming it', async () => {
    const left = await onHand(coffee);
    const n = Math.floor(left / 18) + 1;
    expect(errorOf(await cashier.post('/sales', { lines: [{ productId: latte.id, quantity: String(n), options: [opt(size, 'Regular'), opt(milkGroup, 'Dairy')] }], payments: cash(String(n * 9000)) }))).toMatch(/Insufficient stock for (Coffee beans|Milk|Cups)/);
  });

  it('removing the recipe lets the product track stock again', async () => {
    const r = ok(await owner.put(`/products/${latte.id}/recipe`, { lines: [] }));
    expect(r.lines).toEqual([]);
    ok(await owner.patch(`/products/${latte.id}`, { trackInventory: true }));
  });
});
