import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { DisabledEmailSender } from '../src/shared/email';
import { Client, PASSWORD, setupTestApp, TEST_ENV, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await setupTestApp();
});
afterAll(async () => ctx.close());

/** Follow Better Auth's emailed callback link and return the token our /reset-password page receives. */
async function tokenFromEmail(text: string) {
  const url = new URL(text.match(/https?:\/\/\S+/)![0]);
  const res = await ctx.app.request(`${url.pathname}${url.search}`, { headers: { origin: TEST_ENV.APP_URL } }, TEST_ENV);
  expect(res.status).toBe(302);
  const location = new URL(res.headers.get('location')!);
  expect(location.origin + location.pathname).toBe(`${TEST_ENV.APP_URL}/reset-password`);
  return location.searchParams.get('token')!;
}

describe('email flows', () => {
  it('forgot password: emailed single-use link resets the password and signs out other sessions', async () => {
    const email = `forgot-${Date.now()}@example.com`;
    const owner = await ctx.registerBusiness({ email });
    const anon = ctx.client();
    const req = await anon.post('/auth/request-password-reset', { email, redirectTo: `${TEST_ENV.APP_URL}/reset-password` });
    expect(req.status).toBe(200);
    const msg = ctx.email.sent.at(-1)!;
    expect(msg).toMatchObject({ to: email, subject: 'Set your password' });
    expect(msg.html).toContain('Choose a password');
    const token = await tokenFromEmail(msg.text);
    expect((await anon.post('/auth/reset-password', { newPassword: 'a-brand-new-password-1', token })).status).toBe(200);
    expect((await anon.post('/auth/reset-password', { newPassword: 'another-password-22', token })).status).toBe(400); // single use
    expect((await owner.get('/me')).status).toBe(401); // previous session revoked
    expect((await ctx.client().post('/auth/sign-in/email', { email, password: PASSWORD })).status).toBe(401);
    await ctx.signIn(email, 'a-brand-new-password-1');
    // Unknown emails get the same response and no email.
    const before = ctx.email.sent.length;
    expect((await anon.post('/auth/request-password-reset', { email: 'nobody@example.com', redirectTo: `${TEST_ENV.APP_URL}/reset-password` })).status).toBe(200);
    expect(ctx.email.sent.length).toBe(before);
  });

  it('invites staff by email instead of a temporary password', async () => {
    const owner = await ctx.registerBusiness({ businessName: 'Invite Shop' });
    const roles = (await owner.get('/roles')).body.data;
    const email = `invitee-${Date.now()}@example.com`;
    const res = await owner.post('/users', { name: 'Nita', email, roleIds: [roles.find((r: any) => r.templateKey === 'cashier').id] });
    expect(res.status).toBe(201);
    expect(res.body.data.invited).toBe(true);
    const msg = ctx.email.sent.at(-1)!;
    expect(msg.to).toBe(email);
    expect(msg.subject).toMatch(/choose a password/);
    expect(msg.text).toContain('Invite Shop');
    const token = await tokenFromEmail(msg.text);
    await ctx.client().post('/auth/reset-password', { newPassword: 'nita-chose-this-1', token });
    const staff = await ctx.signIn(email, 'nita-chose-this-1', owner.orgId!);
    const context = await staff.get('/me/context');
    expect(context.status).toBe(200);
    expect(context.body.data.member.mustChangePassword).toBe(false);
    expect(context.body.data.capabilities).toEqual({ email: true, attachments: true });
  });

  it('requires a temporary password when email delivery is not configured', async () => {
    const app = createApp({ db: ctx.db, email: new DisabledEmailSender() });
    const owner = new Client(app);
    const reg = await owner.post('/registration', { name: 'No Mail', email: `nomail-${Date.now()}@example.com`, password: PASSWORD, businessName: 'No Mail Co' });
    owner.orgId = reg.body.data.organization.id;
    const roles = (await owner.get('/roles')).body.data;
    const res = await owner.post('/users', { name: 'X', email: `x-${Date.now()}@example.com`, roleIds: [roles[1].id] });
    expect(res.status).toBe(422);
    expect(res.body.error.message).toMatch(/temporary password/);
    expect((await owner.get('/me/context')).body.data.capabilities.email).toBe(false);
  });
});
