import { Hono } from 'hono';
import { changePasswordSchema, registerSchema, setPasswordSchema, userPreferencesSchema } from '@bms/contracts';
import { AppError, BusinessRuleError, ConflictError } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { rateLimit, requestMeta, requireUser } from '../../../middleware/core';
import { tenant } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { timed } from '../../../shared/server-timing';
import { organizationContext } from '../../tenancy/application/organization-service';
import { UserAccountRepository } from '../infrastructure/user-account-repository';
import { googleSignInEnabled } from '../infrastructure/auth';
import type { BusinessProvisioner } from '../application/ports';

function mapAuthError(err: unknown): never {
  const e = err as { statusCode?: number; status?: string | number; body?: { code?: string; message?: string }; message?: string };
  if (e && typeof e === 'object' && 'statusCode' in e && typeof e.statusCode === 'number') {
    const code = e.body?.code ?? '';
    if (code.includes('USER_ALREADY_EXISTS') || e.statusCode === 422) throw new ConflictError(e.body?.message ?? 'An account with this email already exists');
    throw new AppError(e.statusCode === 401 ? 'UNAUTHENTICATED' : 'VALIDATION_ERROR', e.body?.message ?? e.message ?? 'Authentication error', e.statusCode);
  }
  throw err;
}

/** Identity routes. Business creation is injected (composition root) so identity stays free of tenancy/roles/plans internals. */
export const createIdentityRoutes = (businesses: BusinessProvisioner) =>
  new Hono<AppEnv>()
  /** Public: which ways to sign in and recover an account the sign-in pages should offer. */
  .get('/sign-in-options', (c) => ok(c, { google: googleSignInEnabled(c.env), passwordResetEmail: c.get('email').deliverable }))

  /** Register an account and its business in one step (Free plan assigned automatically). */
  .post('/registration', rateLimit('auth'), validate('json', registerSchema), async (c) => {
    const input = c.req.valid('json');
    const auth = c.get('auth');
    const result = await auth.api
      .signUpEmail({ body: { name: input.name, email: input.email, password: input.password }, returnHeaders: true, headers: c.req.raw.headers })
      .catch(mapAuthError);
    const userId = result.response.user.id;
    const { organization } = await businesses.provisionBusiness(c.get('db'), { id: userId }, { name: input.businessName }, requestMeta(c));
    for (const cookie of result.headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
    return created(c, { user: { id: userId, name: input.name, email: input.email }, organization: { id: organization.id, name: organization.name } });
  })

  /** Create an additional business for the signed-in user (or recover a registration whose business step failed). */
  .post('/organizations', requireUser(), rateLimit('api'), validate('json', registerSchema.pick({ businessName: true })), async (c) => {
    const { organization } = await businesses.provisionBusiness(c.get('db'), c.get('user')!, { name: c.req.valid('json').businessName }, requestMeta(c));
    return created(c, { id: organization.id, name: organization.name });
  })

  .get('/me', requireUser(), async (c) => {
    const u = c.get('user')!;
    const account = new UserAccountRepository(c.get('db'), u.id);
    const [memberships, platformRole, signIn] = await Promise.all([account.memberships(), account.platformRole(), account.signInMethods()]);
    return ok(c, {
      user: u,
      signIn,
      memberships: memberships.map((m) => ({ ...m, onboardingCompleted: !!m.onboardingCompleted })),
      platformRole,
    });
  })

  /** Everything the UI needs to render for the active business: permissions, entitlements, theme. */
  .get('/me/context', requireUser(), timed('tenant', tenant()), async (c) => {
    const t = c.get('tenant');
    const [{ organization: org, settings, theme }, preferences] = await Promise.all([
      organizationContext(c.get('db'), t.organizationId),
      new UserAccountRepository(c.get('db'), t.userId).touchMembership(t.memberId),
    ]);
    return ok(c, {
      organization: {
        id: org.id, name: org.name, legalName: org.legalName, baseCurrency: org.baseCurrency, timezone: org.timezone,
        onboardingCompleted: !!org.onboardingCompletedAt, taxId: org.taxId, address: org.address, phone: org.phone,
      },
      member: { id: t.memberId, isOwner: t.isOwner, mustChangePassword: t.mustChangePassword, preferences: preferences ?? { colorMode: 'system' } },
      permissions: t.isOwner ? 'all' : [...t.permissions],
      entitlements: t.entitlements,
      theme,
      settings: {
        allowNegativeStock: settings?.allowNegativeStock ?? false, receiptHeader: settings?.receiptHeader, receiptFooter: settings?.receiptFooter,
        serviceChargePercent: settings?.serviceChargePercent ?? '0', serviceChargeScope: settings?.serviceChargeScope ?? 'bills', tipsEnabled: settings?.tipsEnabled ?? false,
        hiddenMenus: settings?.hiddenMenus ?? [],
      },
      capabilities: { email: c.get('email').deliverable, attachments: !!c.get('storage') },
    });
  })

  .patch('/me/preferences', requireUser(), timed('tenant', tenant()), validate('json', userPreferencesSchema), async (c) => {
    const t = c.get('tenant');
    const prefs = c.req.valid('json');
    await new UserAccountRepository(c.get('db'), t.userId).setPreferences(t.memberId, prefs);
    return ok(c, prefs);
  })

  .post('/me/password', requireUser(), rateLimit('auth'), validate('json', changePasswordSchema), async (c) => {
    const input = c.req.valid('json');
    if (input.currentPassword === input.newPassword) throw new BusinessRuleError('Choose a password different from the current one');
    const result = await c
      .get('auth')
      .api.changePassword({ body: { ...input, revokeOtherSessions: true }, headers: c.req.raw.headers, returnHeaders: true })
      .catch(mapAuthError);
    await new UserAccountRepository(c.get('db'), c.get('user')!.id).clearMustChangePassword();
    for (const cookie of result.headers.getSetCookie()) c.header('Set-Cookie', cookie, { append: true });
    return ok(c, { changed: true });
  })

  /** Someone who signs in with Google sets a password too (refused once they have one: use /me/password). */
  .post('/me/password/new', requireUser(), rateLimit('auth'), validate('json', setPasswordSchema), async (c) => {
    const account = new UserAccountRepository(c.get('db'), c.get('user')!.id);
    if ((await account.signInMethods()).password) throw new BusinessRuleError('You already have a password. Change it with your current password.');
    await c.get('auth').api.setPassword({ body: { newPassword: c.req.valid('json').newPassword }, headers: c.req.raw.headers }).catch(mapAuthError);
    await account.clearMustChangePassword();
    return ok(c, { changed: true });
  });
