/** Kitchen screen with bump (Pro: printers and devices): docs/plans/hardware-extras.md. */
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

describe('kitchen screen', () => {
  let owner: Client;
  let cashier: Client;
  let soup: any;
  let tea: any;
  let kitchen: any;
  let bar: any;

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    const food = ok(await owner.post('/categories', { name: 'Food' }), 201);
    const drinks = ok(await owner.post('/categories', { name: 'Drinks' }), 201);
    soup = ok(await owner.post('/products', { name: 'Fish amok', sku: 'AMK', sellingPrice: '12000', initialStock: '20', categoryId: food.id }), 201);
    tea = ok(await owner.post('/products', { name: 'Iced tea', sku: 'TEA', sellingPrice: '3000', initialStock: '20', categoryId: drinks.id }), 201);
    kitchen = ok(await owner.post('/kitchen-stations', { name: 'Kitchen', categoryIds: [food.id], display: true }), 201);
    bar = ok(await owner.post('/kitchen-stations', { name: 'Bar', categoryIds: [drinks.id] }), 201);
  });

  it('shows a screen station\'s orders, oldest first, and never prints them', async () => {
    expect(kitchen.display).toBe(true);
    ok(await cashier.post('/sales', { lines: [{ productId: soup.id, quantity: '2' }, { productId: tea.id, quantity: '1' }], payments: [{ method: 'cash', amount: '27000' }] }), 201);
    ok(await cashier.post('/sales', { lines: [{ productId: soup.id, quantity: '1' }], payments: [{ method: 'cash', amount: '12000' }] }), 201);
    const screen = ok(await cashier.get(`/kitchen-screen?stationIds=${kitchen.id},${bar.id}`));
    // The bar prints: only the kitchen is on this screen.
    expect(screen.stations).toEqual([{ id: kitchen.id, name: 'Kitchen' }]);
    expect(screen.open.map((t: any) => t.items.map((i: any) => `${Number(i.quantity)} ${i.name}`))).toEqual([['2 Fish amok'], ['1 Fish amok']]);
    // A printer set up for both stations gets only the bar's ticket.
    const printed = ok(await cashier.post('/kitchen-tickets/claim', { stationIds: [kitchen.id, bar.id] }));
    expect(printed.map((t: any) => t.stationName)).toEqual(['Bar']);
  });

  it('bumps a ticket off the screen once, and brings it back', async () => {
    const [first] = ok(await cashier.get(`/kitchen-screen?stationIds=${kitchen.id}`)).open;
    const bumped = ok(await cashier.post(`/kitchen-tickets/${first.id}/bump`));
    expect(bumped).toMatchObject({ status: 'bumped', bumpedAt: expect.any(String) });
    // A second cook taps it too: still done, nothing else changes.
    expect(ok(await cashier.post(`/kitchen-tickets/${first.id}/bump`)).status).toBe('bumped');
    let screen = ok(await cashier.get(`/kitchen-screen?stationIds=${kitchen.id}`));
    expect([screen.open.length, screen.done.map((t: any) => t.id)]).toEqual([1, [first.id]]);
    // Bumped by mistake: back on the screen.
    ok(await cashier.post(`/kitchen-tickets/${first.id}/reprint`));
    screen = ok(await cashier.get(`/kitchen-screen?stationIds=${kitchen.id}`));
    expect(screen.open.map((t: any) => t.id)).toContain(first.id);
    expect(screen.done).toEqual([]);
  });

  it('needs the kitchen screen permission', async () => {
    const stock = (await createStaff(ctx, owner, ['inventory_staff'])).client;
    expect((await stock.get(`/kitchen-screen?stationIds=${kitchen.id}`)).status).toBe(403);
    expect((await cashier.get('/kitchen-screen?stationIds=nope')).status).toBe(422);
  });
});
