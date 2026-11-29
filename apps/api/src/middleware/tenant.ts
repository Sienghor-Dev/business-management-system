import { createMiddleware } from 'hono/factory';
import type { Context } from 'hono';
import { PERMISSIONS, MODULES, type FeatureCode, type PermissionCode } from '@bms/contracts';
import { AppError, FeatureLockedError, ForbiddenError, UnauthenticatedError, ValidationError } from '@bms/shared';
import type { AppEnv } from '../config/env';
import { loadTenantContext } from '../modules/access-control/infrastructure/tenant-context-loader';
import { requestMeta } from './core';
import type { ServiceScope } from '../shared/context';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Paths a member who must change their password may still use. */
const PASSWORD_CHANGE_EXEMPT = ['/api/v1/me'];

/** Resolve the active organization from the X-Organization-Id header and verify membership. */
export const tenant = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    const user = c.get('user');
    if (!user) throw new UnauthenticatedError();
    const orgId = c.req.header('x-organization-id');
    if (!orgId) throw new ValidationError('X-Organization-Id header is required');
    if (!UUID.test(orgId)) throw new ForbiddenError('You do not have access to this business');
    const ctx = await loadTenantContext(c.get('db'), user.id, orgId);
    if (ctx.mustChangePassword && !PASSWORD_CHANGE_EXEMPT.some((p) => c.req.path.startsWith(p))) {
      throw new AppError('FORBIDDEN', 'You must change your temporary password before continuing', 403, { reason: 'PASSWORD_CHANGE_REQUIRED' });
    }
    c.set('tenant', ctx);
    await next();
  });

const PERMISSION_FEATURE = new Map<string, FeatureCode>(PERMISSIONS.map((p) => [p.code, p.feature]));
const FEATURE_NAME = new Map<string, string>(MODULES.flatMap((m) => m.features.map((f) => [f.code, f.name] as const)));

function assertFeature(c: Context<AppEnv>, feature: FeatureCode, level: 'read' | 'write') {
  const access = c.get('tenant').entitlements.features[feature] ?? 'none';
  if (access === 'full') return;
  if (access === 'read_only' && level === 'read') return;
  throw new FeatureLockedError(FEATURE_NAME.get(feature) ?? feature, access === 'read_only');
}

/**
 * Authorize the request: the member must hold at least one of the listed permissions AND the
 * organization must be entitled to the feature that owns *that* permission (read access for GET,
 * full access otherwise). A permission whose feature is not entitled does not count, even if
 * another listed permission's feature is entitled (audit F-15).
 */
export const requires = (...anyOf: PermissionCode[]) =>
  Object.assign(createMiddleware<AppEnv>(async (c, next) => {
    const t = c.get('tenant');
    const level = c.req.method === 'GET' || c.req.method === 'HEAD' ? 'read' : 'write';
    const entitled = (p: PermissionCode) => {
      const f = PERMISSION_FEATURE.get(p);
      if (!f) return true;
      const a = t.entitlements.features[f] ?? 'none';
      return a === 'full' || (a === 'read_only' && level === 'read');
    };
    const usable = anyOf.filter(entitled);
    // Not entitled to any feature behind the permissions: report the feature as locked.
    if (usable.length === 0) assertFeature(c, PERMISSION_FEATURE.get(anyOf[0]!)!, level);
    if (!t.isOwner && !usable.some((p) => t.permissions.has(p))) {
      // The member only holds permissions of locked features: say which feature is locked.
      const held = anyOf.find((p) => t.permissions.has(p));
      if (held && PERMISSION_FEATURE.get(held)) assertFeature(c, PERMISSION_FEATURE.get(held)!, level);
      throw new ForbiddenError('You do not have permission to perform this action', { required: anyOf });
    }
    await next();
  }), { permissions: anyOf });

export const requiresFeature = (feature: FeatureCode, level?: 'read' | 'write') =>
  createMiddleware<AppEnv>(async (c, next) => {
    assertFeature(c, feature, level ?? (c.req.method === 'GET' ? 'read' : 'write'));
    await next();
  });

/** Build the service scope for application services. */
export function scopeOf(c: Context<AppEnv>): ServiceScope {
  return { db: c.get('db'), tenant: c.get('tenant'), meta: requestMeta(c) };
}
