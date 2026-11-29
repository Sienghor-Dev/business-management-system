import type { AccessLevel, FeatureCode, LimitKey, PermissionCode } from '@bms/contracts';
import type { Database } from '@bms/database';

export interface EntitlementSnapshot {
  /** Access level per feature code; missing = none. */
  features: Partial<Record<FeatureCode, AccessLevel>>;
  limits: Partial<Record<LimitKey, number | null>>;
  subscriptions: { id: string; planCode: string; planName: string; status: string; currentPeriodEnd: string | null; trialEndsAt: string | null }[];
}

export interface TenantContext {
  organizationId: string;
  organization: { id: string; name: string; baseCurrency: string; timezone: string; status: string };
  userId: string;
  memberId: string;
  isOwner: boolean;
  mustChangePassword: boolean;
  permissions: ReadonlySet<PermissionCode>;
  entitlements: EntitlementSnapshot;
}

export interface RequestMeta {
  requestId: string;
  ipAddress: string | null;
  userAgent: string | null;
}

/** Everything an application service needs to act on behalf of a tenant user. */
export interface ServiceScope {
  db: Database;
  tenant: TenantContext;
  meta: RequestMeta;
}

export function hasFeature(tenant: TenantContext, feature: FeatureCode, level: 'read' | 'write' = 'write'): boolean {
  const access = tenant.entitlements.features[feature] ?? 'none';
  return level === 'read' ? access !== 'none' : access === 'full';
}

export function can(tenant: TenantContext, permission: PermissionCode): boolean {
  return tenant.isOwner || tenant.permissions.has(permission);
}
