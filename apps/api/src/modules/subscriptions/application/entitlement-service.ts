import type { DbExecutor } from '@bms/database';
import type { EntitlementSnapshot } from '../../../shared/context';
import { resolveEntitlements } from '../domain/entitlements';
import { SubscriptionRepository } from '../infrastructure/subscription-repository';

/** Centralized entitlement resolution — the only place that decides feature access. */
export async function loadEntitlements(db: DbExecutor, organizationId: string, now = new Date()): Promise<EntitlementSnapshot> {
  const inputs = await new SubscriptionRepository(db).loadEntitlementInputs(organizationId);
  return resolveEntitlements({ ...inputs, now });
}
