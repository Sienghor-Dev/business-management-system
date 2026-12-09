import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PASSWORD, TEST_ENV, setupTestApp, type Client, type TestContext } from './helpers';

/**
 * "Continue with Google" (docs/plans/google-sign-in.md). Google's token endpoint is faked: it returns an ID token
 * for whichever Google user the test chooses, as Google would after the person picks their account.
 */
let ctx: TestContext;
beforeAll(async () => {
  TEST_ENV.GOOGLE_CLIENT_ID = 'test-client.apps.googleusercontent.com';
  TEST_ENV.GOOGLE_CLIENT_SECRET = 'test-secret';
  ctx = await setupTestApp();
});
afterAll(async () => {
  delete TEST_ENV.GOOGLE_CLIENT_ID;
  delete TEST_ENV.GOOGLE_CLIENT_SECRET;
  await ctx.close();
});
afterEach(() => vi.unstubAllGlobals());

const b64url = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');

/** Goes through the Google round trip in `client` and returns where the browser is sent back to. */
async function continueWithGoogle(client: Client, google: { sub: string; email: string; verified?: boolean; name?: string }) {
  const start = await client.post('/auth/sign-in/social', {
    provider: 'google',
    callbackURL: `${TEST_ENV.APP_URL}/`,
    newUserCallbackURL: `${TEST_ENV.APP_URL}/select-business`,
    errorCallbackURL: `${TEST_ENV.APP_URL}/login`,
  });
  expect(start.status, JSON.stringify(start.body)).toBe(200);
  const state = new URL(start.body.url).searchParams.get('state')!;
  const idToken = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({
    iss: 'https://accounts.google.com', aud: TEST_ENV.GOOGLE_CLIENT_ID, sub: google.sub, email: google.email,
    email_verified: google.verified ?? true, name: google.name ?? 'Google User', iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600,
  })}.`;
  const realFetch = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('https://oauth2.googleapis.com/token')) {
      return new Response(JSON.stringify({ access_token: 'at', id_token: idToken, token_type: 'Bearer', expires_in: 3600, scope: 'openid email profile' }), { headers: { 'content-type': 'application/json' } });
    }
    return realFetch(input, init);
  });
  const back = await client.get(`/auth/callback/google?code=test-code&state=${encodeURIComponent(state)}`);
  vi.unstubAllGlobals();
  expect(back.status).toBe(302);
  return back.headers.get('location')!;
}

describe('Continue with Google', () => {
  it('tells the sign-in page what it can offer', async () => {
    const options = (await ctx.client().get('/sign-in-options')).body.data;
    expect(options).toEqual({ google: true, passwordResetEmail: true });
  });

  it('creates an account for a new Google user, who then creates their business', async () => {
    const c = ctx.client();
    const location = await continueWithGoogle(c, { sub: 'g-new', email: 'new.owner@gmail.com', name: 'New Owner' });
    expect(location).toBe(`${TEST_ENV.APP_URL}/select-business`);
    const me = (await c.get('/me')).body.data;
    expect(me.user.email).toBe('new.owner@gmail.com');
    expect(me.memberships).toEqual([]);
    expect(me.signIn).toEqual({ password: false, google: true });
    expect((await c.post('/organizations', { businessName: 'Google Café' })).status).toBe(201);
  });

  it('gets someone who forgot their password back into the same account, and ends the old password', async () => {
    const email = `forgetful-${Date.now()}@gmail.com`;
    const before = await ctx.registerBusiness({ email, businessName: 'Forgetful Shop' });
    const c = ctx.client();
    expect(await continueWithGoogle(c, { sub: 'g-forgetful', email })).toBe(`${TEST_ENV.APP_URL}/`);
    const me = (await c.get('/me')).body.data;
    expect(me.memberships.map((m: { name: string }) => m.name)).toEqual(['Forgetful Shop']);
    expect(me.signIn).toEqual({ password: false, google: true });
    // The password was never proven to belong to the owner of the address: it and its sessions end.
    expect((await before.get('/me')).status).toBe(401);
    expect((await ctx.client().post('/auth/sign-in/email', { email, password: PASSWORD })).status).toBe(401);

    // They can choose a new password from Account settings, once.
    expect((await c.post('/me/password/new', { newPassword: 'a-brand-new-password' })).status).toBe(200);
    expect((await c.post('/me/password/new', { newPassword: 'another-new-password' })).status).toBe(422);
    await ctx.signIn(email, 'a-brand-new-password');
    // Signing in with Google again leaves that password alone.
    await continueWithGoogle(ctx.client(), { sub: 'g-forgetful', email });
    await ctx.signIn(email, 'a-brand-new-password');
  });

  it('does not join a Google account whose address Google has not verified', async () => {
    const email = `unverified-${Date.now()}@example.com`;
    await ctx.registerBusiness({ email });
    const location = await continueWithGoogle(ctx.client(), { sub: 'g-unverified', email, verified: false });
    expect(location).toMatch(/\/login\?error=account_not_linked/);
    await ctx.signIn(email, PASSWORD); // the password still works
  });

  it('lets an invited staff member in with Google without asking for the temporary password', async () => {
    const owner = await ctx.registerBusiness();
    const roles = (await owner.get('/roles')).body.data as { id: string; templateKey: string | null }[];
    const email = `cashier-${Date.now()}@gmail.com`;
    const added = await owner.post('/users', { name: 'Cashier', email, roleIds: [roles.find((r) => r.templateKey === 'cashier')!.id], temporaryPassword: 'temporary-pass-1' });
    expect(added.status, JSON.stringify(added.body)).toBe(201);
    const c = ctx.client();
    await continueWithGoogle(c, { sub: 'g-cashier', email });
    c.orgId = owner.orgId;
    const context = (await c.get('/me/context')).body.data;
    expect(context.member.mustChangePassword).toBe(false);
    // The temporary password the owner chose no longer opens the account.
    expect((await ctx.client().post('/auth/sign-in/email', { email, password: 'temporary-pass-1' })).status).toBe(401);
  });
});

describe('without a Google client', () => {
  it('hides the option', async () => {
    const id = TEST_ENV.GOOGLE_CLIENT_ID;
    delete TEST_ENV.GOOGLE_CLIENT_ID;
    try {
      expect((await ctx.client().get('/sign-in-options')).body.data.google).toBe(false);
    } finally {
      TEST_ENV.GOOGLE_CLIENT_ID = id;
    }
  });
});
