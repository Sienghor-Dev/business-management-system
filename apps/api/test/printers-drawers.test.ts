/** Printers and cash drawer (Advanced POS): docs/plans/printers-drawers.md. */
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
/** "Bar: 2 × Iced latte (Large) “less ice”" — a ticket as the kitchen reads it. */
const show = (t: any) => `${t.kind === 'void' ? 'VOID ' : ''}${t.stationName} ${t.label}: ${t.items.map((i: any) => `${Number(i.quantity)} × ${i.name}${i.options.length ? ` (${i.options.join(', ')})` : ''}${i.note ? ` “${i.note}”` : ''}`).join(', ')}`;

describe('printers and cash drawer', () => {
  let owner: Client;
  let cashier: Client;
  let stock: Client;
  let latte: any;
  let croissant: any;
  let water: any;
  let size: any;
  let kitchen: any;
  let bar: any;
  let seen = 0;
  /** Tickets made since the last call, oldest first. */
  const newTickets = async () => {
    const all = ok(await cashier.get('/kitchen-tickets')).tickets.slice().reverse();
    const fresh = all.slice(seen);
    seen = all.length;
    return fresh.map(show);
  };

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    stock = (await createStaff(ctx, owner, ['inventory_staff'])).client;
    const drinks = ok(await owner.post('/categories', { name: 'Drinks' }), 201);
    const food = ok(await owner.post('/categories', { name: 'Food' }), 201);
    latte = ok(await owner.post('/products', { name: 'Iced latte', sku: 'LAT-1', sellingPrice: '8000', initialStock: '50', categoryId: drinks.id }), 201);
    croissant = ok(await owner.post('/products', { name: 'Croissant', sku: 'CRO-1', sellingPrice: '5000', initialStock: '50', categoryId: food.id }), 201);
    water = ok(await owner.post('/products', { name: 'Water', sku: 'WAT-1', sellingPrice: '1000', initialStock: '50' }), 201);
    kitchen = { categoryIds: [food.id] };
    bar = { categoryIds: [drinks.id] };
  });

  it('is part of the Advanced POS add-on', async () => {
    expect((await owner.get('/kitchen-stations')).status).toBe(402);
    expect((await owner.post('/kitchen-stations', { name: 'Kitchen' })).status).toBe(402);
    expect((await cashier.post('/cash-drawer/open', { reason: 'Change for a customer' })).status).toBe(402);
    ok(await owner.post('/subscription/trials', { planCode: 'pos_advanced' }), 201);
    size = ok(await owner.post('/option-groups', { name: 'Size', minSelect: 1, maxSelect: 1, options: [{ name: 'Regular', isDefault: true }, { name: 'Large', priceDelta: '2000' }] }), 201);
    ok(await owner.put(`/products/${latte.id}/option-groups`, { groupIds: [size.id] }));
  });

  it('sets up kitchen and bar stations by category', async () => {
    kitchen = ok(await owner.post('/kitchen-stations', { name: 'Kitchen', ...kitchen }), 201);
    bar = ok(await owner.post('/kitchen-stations', { name: 'Bar', ...bar }), 201);
    expect(errorOf(await owner.post('/kitchen-stations', { name: 'kitchen' }), 409)).toBe('A station with this name already exists');
    // Cashiers see the stations (to choose a printer for them) but do not set them up.
    expect((await cashier.post('/kitchen-stations', { name: 'Grill' })).status).toBe(403);
    expect(ok(await cashier.get('/kitchen-stations')).map((s: any) => s.name)).toEqual(['Kitchen', 'Bar']);
  });

  let bill: any;
  it('sends what a bill has not sent yet, each item to its station', async () => {
    const t1 = ok(await owner.post('/tables', { name: '1' }), 201);
    bill = ok(await cashier.post('/open-orders', {
      tableId: t1.id,
      lines: [{ productId: latte.id, quantity: '2', options: [size.options[1].id], note: 'less ice' }, { productId: croissant.id, quantity: '1' }, { productId: water.id, quantity: '1' }],
    }), 201);
    expect(bill.unsentToKitchen).toBe('4.000000');
    const sent = ok(await cashier.post(`/open-orders/${bill.id}/send`));
    expect(sent.sent).toEqual({ items: '4.000000', tickets: 2 });
    expect(sent.unsentToKitchen).toBe('0.000000');
    // Sending is not a change to the bill: other devices' copies stay current.
    expect(sent.version).toBe(bill.version);
    // Water is in no station's category: it prints nowhere.
    expect(await newTickets()).toEqual(['Kitchen Table 1: 1 × Croissant', 'Bar Table 1: 2 × Iced latte (Large) “less ice”']);
    // Nothing new: nothing printed.
    expect(ok(await cashier.post(`/open-orders/${bill.id}/send`)).sent).toEqual({ items: '0.000000', tickets: 0 });
    expect(await newTickets()).toEqual([]);
  });

  it('prints a void ticket for items taken off after they were sent', async () => {
    bill = ok(await cashier.put(`/open-orders/${bill.id}/lines`, {
      version: bill.version,
      lines: [{ productId: latte.id, quantity: '1', options: [size.options[1].id], note: 'less ice' }, { productId: croissant.id, quantity: '3' }, { productId: water.id, quantity: '1' }],
    }));
    expect(bill.unsentToKitchen).toBe('2.000000');
    ok(await cashier.post(`/open-orders/${bill.id}/send`));
    expect(await newTickets()).toEqual(['Kitchen Table 1: 2 × Croissant', 'VOID Bar Table 1: 1 × Iced latte (Large) “less ice”']);
  });

  it('lets a device collect its stations’ tickets once, and print one again', async () => {
    const barTickets = ok(await cashier.post('/kitchen-tickets/claim', { stationIds: [bar.id] }));
    expect(barTickets.map(show)).toEqual(['Bar Table 1: 2 × Iced latte (Large) “less ice”', 'VOID Bar Table 1: 1 × Iced latte (Large) “less ice”']);
    // Another device printing for the bar gets nothing: they are printed.
    expect(ok(await owner.post('/kitchen-tickets/claim', { stationIds: [bar.id] }))).toEqual([]);
    const again = ok(await owner.post(`/kitchen-tickets/${barTickets[0].id}/reprint`));
    expect(again).toMatchObject({ status: 'pending', printedAt: null });
    expect(ok(await owner.post('/kitchen-tickets/claim', { stationIds: [bar.id, kitchen.id] })).map(show)).toEqual([
      'Kitchen Table 1: 1 × Croissant', 'Bar Table 1: 2 × Iced latte (Large) “less ice”', 'Kitchen Table 1: 2 × Croissant',
    ]);
    const list = ok(await cashier.get('/kitchen-tickets', { stationId: bar.id })).tickets;
    expect(list.every((t: any) => t.status === 'printed')).toBe(true);
    errorOf(await cashier.post('/kitchen-tickets/claim', { stationIds: [] }));
  });

  it('sends the rest when a bill is paid; cancelling voids what is left', async () => {
    // A croissant added and not sent: paying part of the bill sends it first.
    bill = ok(await cashier.put(`/open-orders/${bill.id}/lines`, {
      version: bill.version,
      lines: [...bill.lines.map((l: any) => ({ productId: l.productId, quantity: l.quantity, options: l.options, note: l.note ?? undefined })), { productId: croissant.id, quantity: '1', note: 'warm' }],
    }));
    const latteLine = bill.lines.find((l: any) => l.productId === latte.id);
    ok(await cashier.post('/sales', { lines: [], openOrder: { id: bill.id, version: bill.version, lines: [{ lineId: latteLine.id, quantity: '1' }] }, payments: cash('10000') }), 201);
    expect(await newTickets()).toEqual(['Kitchen Table 1: 1 × Croissant “warm”']);
    // What was paid is done; what is left stays sent.
    bill = ok(await cashier.get(`/open-orders/${bill.id}`));
    expect(bill.unsentToKitchen).toBe('0.000000');
    ok(await cashier.post(`/open-orders/${bill.id}/send`));
    expect(await newTickets()).toEqual([]);
    ok(await cashier.post(`/open-orders/${bill.id}/cancel`, { version: bill.version, reason: 'Customer left' }));
    expect(await newTickets()).toEqual(['VOID Kitchen Table 1: 3 × Croissant, 1 × Croissant “warm”']);
  });

  it('sends a counter sale’s items when it is completed', async () => {
    const sale = ok(await cashier.post('/sales', { lines: [{ productId: croissant.id, quantity: '2' }, { productId: latte.id, quantity: '1', options: [size.options[0].id] }], customerName: 'Sok', payments: cash('18000') }), 201);
    expect(await newTickets()).toEqual([`Kitchen ${sale.saleNo} · Sok: 2 × Croissant`, `Bar ${sale.saleNo} · Sok: 1 × Iced latte (Regular)`]);
  });

  it('a station deleted keeps its tickets', async () => {
    ok(await owner.delete(`/kitchen-stations/${bar.id}`));
    const list = ok(await cashier.get('/kitchen-tickets')).tickets;
    expect(list.filter((t: any) => t.stationName === 'Bar').every((t: any) => t.stationId === null)).toBe(true);
    ok(await cashier.post('/sales', { lines: [{ productId: latte.id, quantity: '1', options: [size.options[0].id] }], payments: cash('8000') }), 201);
    expect(await newTickets()).toEqual([]);
  });

  it('opens the drawer without a sale only with a reason, and logs it', async () => {
    errorOf(await cashier.post('/cash-drawer/open', { reason: ' ' }));
    expect((await stock.post('/cash-drawer/open', { reason: 'Looking' })).status).toBe(403);
    expect(ok(await cashier.post('/cash-drawer/open', { reason: 'Change for the tip jar' }))).toHaveProperty('openedAt');
    const logs = ok(await owner.get('/audit-logs', { entityType: 'cash_drawer' }));
    expect(logs[0]).toMatchObject({ action: 'cash_drawer.opened', summary: 'Cash drawer opened without a sale: Change for the tip jar' });
  });
});
