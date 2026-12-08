import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createStaff, PASSWORD, setupTestApp, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

describe('registration & onboarding', () => {
  it('registers a business on the Free plan with default roles and locks Finance', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Riverside Mart' });
    const me = await owner.get('/me');
    expect(me.status).toBe(200);
    expect(me.body.data.memberships).toHaveLength(1);

    const context = await owner.get('/me/context');
    expect(context.status).toBe(200);
    const ent = context.body.data.entitlements;
    expect(ent.subscriptions.map((s: any) => [s.planCode, s.status])).toEqual([['free', 'free']]);
    expect(ent.features['inventory.products']).toBe('full');
    expect(ent.features['sales.pos']).toBe('full');
    expect(ent.features['finance.ledger']).toBeUndefined();
    expect(context.body.data.permissions).toBe('all');

    const roles = await owner.get('/roles');
    expect(roles.body.data.map((r: any) => r.name).sort()).toEqual(['Administrator', 'Business Owner', 'Cashier', 'Inventory Staff', 'Manager', 'Viewer']);

    const onboarding = await owner.post('/organization/onboarding', { baseCurrency: 'KHR', timezone: 'Asia/Phnom_Penh', locationName: 'Riverside Store', taxId: 'K001-123456789' });
    expect(onboarding.status).toBe(200);
    expect(onboarding.body.data.organization.onboardingCompletedAt).toBeTruthy();
  });

  it('rejects duplicate email registration', async () => {
    await ctx.registerBusiness({ email: 'dupe@example.com' });
    const res = await ctx.client().post('/registration', { name: 'X', email: 'dupe@example.com', password: PASSWORD, businessName: 'Y' });
    expect(res.status).toBe(409);
  });

  it('rejects unauthenticated access and cross-origin writes', async () => {
    const anon = ctx.client();
    expect((await anon.get('/me')).status).toBe(401);
    const owner = await ctx.registerBusiness();
    const res = await owner.request('PATCH', '/organization', { name: 'Hacked' }, { origin: 'https://evil.example' });
    expect(res.status).toBe(403);
  });
});

describe('Scenario B — permission control', () => {
  it('inventory staff cannot manage users or settings; password change is enforced first', async () => {
    const owner = await ctx.registerBusiness();
    const roles = (await owner.get('/roles')).body.data;
    const inventoryRole = roles.find((r: any) => r.templateKey === 'inventory_staff');
    const email = `inv-${Date.now()}@example.com`;
    const created = await owner.post('/users', { name: 'Ina', email, temporaryPassword: 'temporary-pass-1', roleIds: [inventoryRole.id] });
    expect(created.status).toBe(201);

    const staff = await ctx.signIn(email, 'temporary-pass-1', owner.orgId!);
    const blocked = await staff.get('/roles');
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.details.reason).toBe('PASSWORD_CHANGE_REQUIRED');
    expect((await staff.post('/me/password', { currentPassword: 'temporary-pass-1', newPassword: PASSWORD })).status).toBe(200);

    expect((await staff.get('/users')).status).toBe(403);
    expect((await staff.post('/users', { name: 'X', email: 'x@example.com', temporaryPassword: 'temporary-pass-1', roleIds: [inventoryRole.id] })).status).toBe(403);
    expect((await staff.post('/roles', { name: 'Sneaky', permissions: ['users.manage'] })).status).toBe(403);
    expect((await staff.patch('/organization/settings', { allowNegativeStock: true })).status).toBe(403);
    const ctxRes = await staff.get('/me/context');
    expect(ctxRes.body.data.permissions).toContain('stock.receive');
    expect(ctxRes.body.data.permissions).not.toContain('stock.adjust');
  });

  it('deactivated members lose access immediately', async () => {
    const owner = await ctx.registerBusiness();
    const { client: cashier, memberId } = await createStaff(ctx, owner, ['cashier']);
    expect((await cashier.get('/me/context')).status).toBe(200);
    expect((await owner.post(`/users/${memberId}/deactivate`)).status).toBe(200);
    expect((await cashier.get('/me/context')).status).toBe(403);
  });

  it('owner cannot be deactivated and admins cannot reset passwords of users in other businesses', async () => {
    const ownerA = await ctx.registerBusiness();
    const ownerB = await ctx.registerBusiness();
    const shared = await createStaff(ctx, ownerA, ['cashier']);
    const rolesB = (await ownerB.get('/roles')).body.data;
    const addToB = await ownerB.post('/users', { name: 'Shared', email: shared.email, temporaryPassword: 'ignored-password-1', roleIds: [rolesB.find((r: any) => r.templateKey === 'viewer').id] });
    expect(addToB.status).toBe(201);
    expect(addToB.body.data.existingAccount).toBe(true);
    const reset = await ownerB.post(`/users/${addToB.body.data.id}/reset-password`, { temporaryPassword: 'takeover-password-1' });
    expect(reset.status).toBe(403);
    const users = (await ownerA.get('/users')).body.data;
    const ownerMember = users.find((u: any) => u.isOwner);
    expect((await ownerA.post(`/users/${ownerMember.id}/deactivate`)).status).toBe(422);
  });

  it('enforces the plan user limit', async () => {
    const owner = await ctx.registerBusiness();
    for (let i = 0; i < 4; i++) await createStaff(ctx, owner, ['viewer']);
    const roles = (await owner.get('/roles')).body.data;
    const res = await owner.post('/users', { name: 'Sixth', email: `sixth-${Date.now()}@example.com`, temporaryPassword: 'temporary-pass-1', roleIds: [roles[0].id] });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/plan allows 5/);
  });
});

describe('Scenario I — tenant isolation', () => {
  it('rejects access to another business by header, and hides its records', async () => {
    const a = await ctx.registerBusiness();
    const b = await ctx.registerBusiness();
    const asB = await a.get('/roles', { 'x-organization-id': b.orgId! });
    expect(asB.status).toBe(403);
    const random = await a.get('/roles', { 'x-organization-id': crypto.randomUUID() });
    expect(random.status).toBe(403);
    const rolesB = (await b.get('/roles')).body.data;
    const res = await a.put(`/roles/${rolesB.find((r: any) => r.templateKey === 'viewer').id}`, { name: 'Pwned', permissions: [] });
    expect(res.status).toBe(404);
  });
});

describe('Scenario H — module purchasing & platform administration', () => {
  it('platform admin activates Finance; downgrade leaves read-only access; non-admins are rejected', async () => {
    const owner = await ctx.registerBusiness();
    const admin = await ctx.registerBusiness({ email: `admin-${Date.now()}@example.com` });
    const adminEmail = (await admin.get('/me')).body.data.user.email;
    await ctx.makePlatformAdmin(adminEmail);

    expect((await owner.get('/platform/organizations')).status).toBe(403);

    const activate = await admin.post(`/platform/organizations/${owner.orgId}/subscriptions`, { planCode: 'business', status: 'active', periodMonths: 1 });
    expect(activate.status).toBe(201);
    let context = (await owner.get('/me/context')).body.data;
    expect(context.entitlements.features['finance.ledger']).toBe('full');
    const roles = (await owner.get('/roles')).body.data.map((r: any) => r.templateKey);
    expect(roles).toContain('accountant');
    expect(roles).toContain('payroll_officer');

    const cancel = await admin.patch(`/platform/organizations/${owner.orgId}/subscriptions/${activate.body.data.id}`, { status: 'expired', note: 'Non-payment' });
    expect(cancel.status).toBe(200);
    context = (await owner.get('/me/context')).body.data;
    expect(context.entitlements.features['finance.ledger']).toBe('read_only');
    expect(context.entitlements.features['inventory.products']).toBe('full');

    const detail = await admin.get(`/platform/organizations/${owner.orgId}`);
    expect(detail.body.data.events.map((e: any) => e.toStatus)).toContain('expired');
  });

  it('self-service trial is allowed once per plan', async () => {
    const owner = await ctx.registerBusiness();
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(201);
    expect((await owner.post('/subscription/trials', { planCode: 'business' })).status).toBe(422);
    const sub = await owner.get('/subscription');
    expect(sub.body.data.entitlements.features['finance.expenses']).toBe('full');
  });
});
