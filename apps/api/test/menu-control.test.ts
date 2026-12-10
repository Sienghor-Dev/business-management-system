/** Menu control: a business turns off sidebar items it doesn't use, for everyone (Settings → Menu). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

const ok = (r: { status: number; body: any }, status = 200) => {
  expect(r.status, JSON.stringify(r.body)).toBe(status);
  return r.body.data;
};

describe('menu control', () => {
  it('saves the hidden menu items for the whole business', async () => {
    const owner = await ctx.registerBusiness();
    const cashier = (await createStaff(ctx, owner, ['cashier'])).client;
    expect(ok(await owner.get('/me/context')).settings.hiddenMenus).toEqual([]);

    // Saved once each and in order, whoever reads it.
    ok(await owner.patch('/organization/settings', { hiddenMenus: ['/payroll', '/tables', '/payroll'] }));
    expect(ok(await owner.get('/me/context')).settings.hiddenMenus).toEqual(['/payroll', '/tables']);
    expect(ok(await cashier.get('/me/context')).settings.hiddenMenus).toEqual(['/payroll', '/tables']);
    expect(ok(await owner.get('/organization')).settings.hiddenMenus).toEqual(['/payroll', '/tables']);

    // Only people who manage settings change it, and only with menu paths.
    expect((await cashier.patch('/organization/settings', { hiddenMenus: [] })).status).toBe(403);
    expect((await owner.patch('/organization/settings', { hiddenMenus: ['https://example.com'] })).status).toBe(422);

    // Other settings leave the menu alone; an empty list shows everything again.
    ok(await owner.patch('/organization/settings', { lowStockNotifications: false }));
    expect(ok(await owner.get('/me/context')).settings.hiddenMenus).toEqual(['/payroll', '/tables']);
    ok(await owner.patch('/organization/settings', { hiddenMenus: [] }));
    expect(ok(await owner.get('/me/context')).settings.hiddenMenus).toEqual([]);

    const audit = ok(await owner.get('/audit-logs')) as any[];
    expect(audit.some((a) => a.summary === 'Menu updated')).toBe(true);
  });
});
