import { MODULES, type AccessLevel, type FeatureCode, type LimitKey } from '@bms/contracts';
import type { EntitlementSnapshot } from '../../../shared/context';

export type SubscriptionStatus = 'free' | 'trial' | 'active' | 'pending' | 'past_due' | 'grace_period' | 'cancelled' | 'expired';

export interface SubscriptionFacts {
  id: string;
  planId: string;
  planCode: string;
  planName: string;
  status: SubscriptionStatus;
  currentPeriodEnd: Date | null;
  trialEndsAt: Date | null;
  graceEndsAt: Date | null;
}

export interface EntitlementInputs {
  subscriptions: SubscriptionFacts[];
  planFeatures: Map<string, string[]>;
  planLimits: Map<string, { key: string; value: number | null }[]>;
  overrides: { featureCode: string; mode: 'grant' | 'revoke'; expiresAt: Date | null }[];
  now: Date;
}

const CORE_FEATURES = new Set<string>(MODULES.filter((m) => 'core' in m && m.core).flatMap((m) => m.features.map((f) => f.code)));

/** Does this subscription currently grant (write) access to its plan's features? */
export function isEntitling(s: SubscriptionFacts, now: Date): boolean {
  switch (s.status) {
    case 'free':
    case 'active':
    case 'past_due':
      return true;
    case 'trial':
      return !s.trialEndsAt || s.trialEndsAt > now;
    case 'grace_period':
      return !s.graceEndsAt || s.graceEndsAt > now;
    case 'cancelled':
      // Cancelled subscriptions keep access until the paid period ends.
      return !!s.currentPeriodEnd && s.currentPeriodEnd > now;
    case 'pending':
    case 'expired':
      return false;
  }
}

/**
 * Resolve feature access for an organization.
 * - full: an entitling subscription (or a grant override) includes the feature.
 * - read_only: the business had the feature before (data exists) but no longer pays for it —
 *   historical records stay viewable, new operations are blocked.
 * - none: never had it.
 */
export function resolveEntitlements(input: EntitlementInputs): EntitlementSnapshot {
  const features: Partial<Record<FeatureCode, AccessLevel>> = {};
  const limits: Partial<Record<LimitKey, number | null>> = {};
  const set = (code: string, level: AccessLevel) => {
    const current = features[code as FeatureCode];
    const rank = { none: 0, read_only: 1, full: 2 } as const;
    if (!current || rank[level] > rank[current]) features[code as FeatureCode] = level;
  };

  for (const s of input.subscriptions) {
    const entitling = isEntitling(s, input.now);
    const historical = s.status !== 'pending';
    for (const code of input.planFeatures.get(s.planId) ?? []) {
      if (entitling) set(code, 'full');
      else if (historical) set(code, 'read_only');
    }
    if (entitling) {
      for (const { key, value } of input.planLimits.get(s.planId) ?? []) {
        const k = key as LimitKey;
        if (!(k in limits)) limits[k] = value;
        else {
          const cur = limits[k];
          // null = unlimited wins; otherwise the highest limit applies.
          limits[k] = cur === null || value === null ? null : Math.max(cur ?? 0, value);
        }
      }
    }
  }

  for (const o of input.overrides) {
    if (o.expiresAt && o.expiresAt <= input.now) continue;
    if (o.mode === 'grant') set(o.featureCode, 'full');
    else if (features[o.featureCode as FeatureCode] === 'full') features[o.featureCode as FeatureCode] = 'read_only';
  }

  for (const code of CORE_FEATURES) features[code as FeatureCode] = 'full';

  return {
    features,
    limits,
    subscriptions: input.subscriptions.map((s) => ({
      id: s.id,
      planCode: s.planCode,
      planName: s.planName,
      status: s.status,
      currentPeriodEnd: s.currentPeriodEnd?.toISOString() ?? null,
      trialEndsAt: s.trialEndsAt?.toISOString() ?? null,
    })),
  };
}

/** Time-driven status transitions applied by the scheduled job. */
export function nextStatus(s: SubscriptionFacts & { graceDays: number }, now: Date): { status: SubscriptionStatus; graceEndsAt?: Date } | null {
  if (s.status === 'trial' && s.trialEndsAt && s.trialEndsAt <= now) return { status: 'expired' };
  if (s.status === 'active' && s.currentPeriodEnd && s.currentPeriodEnd <= now) {
    return s.graceDays > 0
      ? { status: 'grace_period', graceEndsAt: new Date(s.currentPeriodEnd.getTime() + s.graceDays * 86400000) }
      : { status: 'expired' };
  }
  if (s.status === 'past_due' && s.currentPeriodEnd && s.currentPeriodEnd <= now) {
    return { status: 'grace_period', graceEndsAt: new Date(now.getTime() + s.graceDays * 86400000) };
  }
  if (s.status === 'grace_period' && s.graceEndsAt && s.graceEndsAt <= now) return { status: 'expired' };
  if (s.status === 'cancelled' && (!s.currentPeriodEnd || s.currentPeriodEnd <= now)) return { status: 'expired' };
  return null;
}
