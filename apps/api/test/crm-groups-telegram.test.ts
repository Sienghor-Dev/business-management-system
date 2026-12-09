/** Customer groups and Telegram messages (both Pro): docs/plans/crm-groups-telegram.md. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { tables } from '@bms/database';
const { telegramBots } = tables;
import { TelegramError, type TelegramApi } from '../src/shared/telegram';
import { createStaff, setupTestApp, TEST_ENV, type Client, type TestContext } from './helpers';

/** A fake Telegram: records what the bot was asked to do. Chat 666 has blocked the bot; `slowDown` answers 429 once. */
const calls: { token: string; method: string; body: Record<string, unknown> }[] = [];
let slowDown = false;
const telegram: TelegramApi = {
  async call<T>(token: string, method: string, body: Record<string, unknown> = {}) {
    calls.push({ token, method, body });
    if (token.startsWith('000')) throw new TelegramError('Unauthorized', 401);
    if (method === 'getMe') return { id: 7001, is_bot: true, username: 'corner_cafe_bot' } as T;
    if (method === 'sendMessage') {
      if (slowDown) {
        slowDown = false;
        throw new TelegramError('Too Many Requests', 429, 3);
      }
      if (body.chat_id === '666') throw new TelegramError('Forbidden: bot was blocked by the user', 403);
    }
    return true as T;
  },
};
const sent = () => calls.filter((c) => c.method === 'sendMessage');

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp({ telegram });
});
afterAll(async () => ctx.close());

const ok = (r: { status: number; body: any }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.data;
};
const TOKEN = '700100:AAHk3x9Q2v_example-token-for-tests-123';

describe('customer groups', () => {
  let owner: Client;
  let cashier: Client;
  const ids: Record<string, string> = {};

  beforeAll(async () => {
    owner = await ctx.registerBusiness();
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    for (const [name, phone] of [['Dara', '012 111 111'], ['Sophea', '012 222 222'], ['Vanna', '012 333 333']] as const) {
      ids[name] = ok(await owner.post('/customers', { name, phone }), 201).id;
    }
  });

  it('are part of Pro: named lists of customers, found by group', async () => {
    expect((await owner.post('/customer-groups', { name: 'VIP' })).status).toBe(402);
    expect(ok(await owner.get(`/customers/${ids.Dara}`)).groups).toEqual([]);
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
    const vip = ok(await owner.post('/customer-groups', { name: 'VIP', description: 'Our best customers' }), 201);
    expect((await owner.post('/customer-groups', { name: 'vip' })).status).toBe(409);
    expect(ok(await owner.post(`/customer-groups/${vip.id}/members`, { customerIds: [ids.Dara, ids.Sophea, ids.Dara] }))).toEqual({ added: 2 });
    // Already in: nothing added twice.
    expect(ok(await owner.post(`/customer-groups/${vip.id}/members`, { customerIds: [ids.Dara] }))).toEqual({ added: 0 });
    const list = ok(await owner.get(`/customers?groupId=${vip.id}`));
    expect(list.map((c: any) => c.name)).toEqual(['Dara', 'Sophea']);
    expect(ok(await owner.get('/customer-groups'))).toEqual([expect.objectContaining({ name: 'VIP', memberCount: 2, telegramCount: 0 })]);
    ok(await owner.post(`/customer-groups/${vip.id}/members/remove`, { customerIds: [ids.Sophea] }));
    expect(ok(await owner.get(`/customers?groupId=${vip.id}`)).map((c: any) => c.name)).toEqual(['Dara']);
  });

  it('are set from a customer\'s profile, and only managers change them', async () => {
    const wholesale = ok(await owner.post('/customer-groups', { name: 'Wholesale' }), 201);
    const vip = ok(await owner.get('/customer-groups')).find((g: any) => g.name === 'VIP');
    const groups = ok(await owner.put(`/customers/${ids.Vanna}/groups`, { groupIds: [wholesale.id, vip.id] }));
    expect(groups.map((g: any) => g.name)).toEqual(['VIP', 'Wholesale']);
    expect(ok(await owner.get(`/customers/${ids.Vanna}`)).groups.map((g: any) => g.name)).toEqual(['VIP', 'Wholesale']);
    expect((await cashier.post('/customer-groups', { name: 'Nope' })).status).toBe(403);
    expect(ok(await cashier.get('/customer-groups')).length).toBe(2);
    // Deleting a group keeps its customers.
    ok(await owner.delete(`/customer-groups/${wholesale.id}`));
    expect(ok(await owner.get(`/customers/${ids.Vanna}`)).groups.map((g: any) => g.name)).toEqual(['VIP']);
  });
});

describe('Telegram messages', () => {
  let owner: Client;
  let cashier: Client;
  let orgId: string;
  let secret: string;
  const ids: Record<string, string> = {};
  /** Telegram posting an update to the business's webhook. */
  const update = async (body: unknown, token = secret) => {
    const res = await ctx.app.request(`/api/v1/telegram/webhook/${orgId}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': token }, body: JSON.stringify(body) }, TEST_ENV);
    return { status: res.status, body: (await res.json()) as any };
  };
  const text = (chatId: number, t: string) => ({ message: { chat: { id: chatId, type: 'private' }, from: { id: chatId }, text: t } });

  beforeAll(async () => {
    owner = await ctx.registerBusiness({ businessName: 'Corner Café' });
    orgId = owner.orgId!;
    cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    for (const [name, phone] of [['Dara', '012 111 111'], ['Sophea', '012 222 222'], ['Blocked', '012 666 666']] as const) {
      ids[name] = ok(await owner.post('/customers', { name, phone }), 201).id;
    }
  });

  it('is part of Pro', async () => {
    expect((await owner.put('/telegram', { token: TOKEN })).status).toBe(402);
    ok(await owner.post('/subscription/trials', { planCode: 'pro' }), 201);
  });

  it('connects the business\'s own bot, keeping its token sealed', async () => {
    expect((await owner.put('/telegram', { token: 'not a token' })).status).toBe(422);
    expect((await owner.put('/telegram', { token: '000123:AAHk3x9Q2v_example-token-for-tests-123' })).body.error.message).toMatch(/did not accept this token/);
    const status = ok(await owner.put('/telegram', { token: TOKEN }));
    expect(status).toMatchObject({ connected: true, username: 'corner_cafe_bot', joinLink: 'https://t.me/corner_cafe_bot?start=join', linkedCount: 0 });
    const hook = calls.find((c) => c.method === 'setWebhook')!;
    expect(hook.body.url).toBe(`http://localhost:5173/api/v1/telegram/webhook/${orgId}`);
    secret = String(hook.body.secret_token);
    const [row] = await ctx.db.select({ sealed: telegramBots.tokenSealed }).from(telegramBots).where(eq(telegramBots.organizationId, orgId));
    expect(row!.sealed).toMatch(/^v1\./);
    expect(row!.sealed).not.toContain(TOKEN.split(':')[1]);
    expect((await cashier.put('/telegram', { token: TOKEN })).status).toBe(403);
  });

  it('links a customer who opens their personal link, or shares their phone number', async () => {
    // Only Telegram (with the secret) may post updates.
    expect((await update(text(101, '/start'), 'wrong')).status).toBe(401);
    const { link } = ok(await owner.get(`/customers/${ids.Dara}/telegram-link`));
    const code = link.split('start=')[1];
    const r = await update(text(101, `/start ${code}`));
    expect(r.body).toMatchObject({ method: 'sendMessage', chat_id: 101, text: expect.stringContaining('Hello Dara') });
    // The shop's link: asks for the phone number, then finds Sophea by it (+855 12 … = 012 …).
    expect((await update(text(102, '/start join'))).body.reply_markup.keyboard[0][0]).toMatchObject({ request_contact: true });
    const shared = await update({ message: { chat: { id: 102, type: 'private' }, from: { id: 102 }, contact: { phone_number: '85512222222', first_name: 'Sophea', user_id: 102 } } });
    expect(shared.body.text).toContain('Hello Sophea');
    // Someone new is added as a customer.
    const fresh = await update({ message: { chat: { id: 103, type: 'private' }, from: { id: 103 }, contact: { phone_number: '+855 99 123 456', first_name: 'Kosal', last_name: 'Chan', user_id: 103 } } });
    expect(fresh.body.text).toContain('Hello Kosal Chan');
    const kosal = ok(await owner.get('/customers?search=Kosal'));
    expect(kosal).toEqual([expect.objectContaining({ name: 'Kosal Chan', phone: '099123456', telegramLinked: true })]);
    // Someone else's contact is refused.
    expect((await update({ message: { chat: { id: 104, type: 'private' }, from: { id: 104 }, contact: { phone_number: '+85512111111', user_id: 999 } } })).body.text).toContain('your own phone number');
    // The blocked customer joined too (and will block the bot later).
    const { link: l3 } = ok(await owner.get(`/customers/${ids.Blocked}/telegram-link`));
    await update(text(666, `/start ${l3.split('start=')[1]}`));
    expect(ok(await owner.get('/telegram')).linkedCount).toBe(4);
    expect(ok(await owner.get(`/customers/${ids.Dara}`)).customer).toMatchObject({ telegramLinked: true });
    expect(ok(await owner.get(`/customers/${ids.Dara}`)).customer.telegramChatId).toBeUndefined();
  });

  it('sends a message to a group in batches; customers who blocked the bot are dropped', async () => {
    const vip = ok(await owner.post('/customer-groups', { name: 'VIP' }), 201);
    ok(await owner.post(`/customer-groups/${vip.id}/members`, { customerIds: [ids.Dara, ids.Sophea, ids.Blocked] }));
    expect((await owner.post('/customer-messages', { body: 'Hi', audience: { kind: 'group', groupId: crypto.randomUUID() } })).status).toBe(404);
    const m = ok(await owner.post('/customer-messages', { body: 'Weekend offer: 20% off all drinks!', audience: { kind: 'group', groupId: vip.id } }), 201);
    expect(m).toMatchObject({ total: 3, status: 'sending', pending: 3 });
    const before = sent().length;
    // Telegram asks to slow down: the app waits and asks again.
    slowDown = true;
    const first = ok(await owner.post(`/customer-messages/${m.id}/send`));
    expect(first).toMatchObject({ retryAfter: 3, pending: 3 });
    const done = ok(await owner.post(`/customer-messages/${m.id}/send`));
    expect(done).toMatchObject({ status: 'sent', sent: 2, failed: 1, pending: 0, retryAfter: null, failures: [expect.objectContaining({ name: 'Blocked', error: 'Blocked the bot' })] });
    // Each was tried (the one Telegram slowed down, twice).
    expect([...new Set(sent().slice(before).map((c) => c.body.chat_id))].sort()).toEqual(['101', '102', '666']);
    // Sending again does nothing more.
    expect(ok(await owner.post(`/customer-messages/${m.id}/send`))).toMatchObject({ status: 'sent', sent: 2 });
    expect(ok(await owner.get(`/customers/${ids.Blocked}`)).customer.telegramLinked).toBe(false);
    expect(ok(await owner.get('/customer-messages'))[0]).toMatchObject({ audience: expect.objectContaining({ label: 'VIP' }), sent: 2, failed: 1 });
  });

  it('sends a sale\'s receipt to its customer', async () => {
    const item = ok(await owner.post('/products', { name: 'Iced latte', sku: 'LAT', sellingPrice: '8000', initialStock: '10' }), 201);
    const sale = ok(await cashier.post('/sales', { customerId: ids.Dara, lines: [{ productId: item.id, quantity: '2' }], payments: [{ method: 'cash', amount: '20000' }] }), 201);
    ok(await cashier.post(`/sales/${sale.id}/telegram-receipt`));
    const receipt = sent().at(-1)!;
    expect(receipt.body.chat_id).toBe('101');
    expect(receipt.body.text).toContain(`Receipt ${sale.saleNo}`);
    expect(receipt.body.text).toContain('2 × Iced latte  16,000 ៛');
    expect(receipt.body.text).toContain('Change  4,000 ៛');
    // No customer, or one not on Telegram: refused.
    const walkIn = ok(await cashier.post('/sales', { lines: [{ productId: item.id, quantity: '1' }], payments: [{ method: 'cash', amount: '8000' }] }), 201);
    expect((await cashier.post(`/sales/${walkIn.id}/telegram-receipt`)).status).toBe(422);
  });

  it('stops when the customer sends /stop, or the business disconnects the bot', async () => {
    expect((await update(text(102, '/stop'))).body.text).toContain('not get messages');
    expect(ok(await owner.get(`/customers/${ids.Sophea}`)).customer.telegramLinked).toBe(false);
    expect((await owner.post('/customer-messages', { body: 'Hello', audience: { kind: 'customer', customerId: ids.Sophea } })).body.error.message).toMatch(/not joined/);
    ok(await owner.delete('/telegram'));
    expect(ok(await owner.get('/telegram'))).toMatchObject({ connected: false, linkedCount: 0 });
    expect(ok(await owner.get('/customers?telegram=linked'))).toEqual([]);
    expect((await update(text(101, '/start'))).status).toBe(401);
  });
});
