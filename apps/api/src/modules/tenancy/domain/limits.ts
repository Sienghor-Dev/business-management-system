import { LIMIT_KEYS, type LimitKey } from '@bms/contracts';
import { BusinessRuleError } from '@bms/shared';
import type { TenantContext } from '../../../shared/context';

/** Enforce a plan usage limit before creating one more of something. */
export function assertWithinLimit(tenant: TenantContext, key: LimitKey, currentCount: number): void {
  const limit = tenant.entitlements.limits[key];
  if (limit === undefined || limit === null) return;
  if (currentCount >= limit) {
    throw new BusinessRuleError(`Your plan allows ${limit} (${LIMIT_KEYS[key].toLowerCase()}). Upgrade to add more.`, { limit: key, value: limit });
  }
}

export function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${base || 'business'}-${crypto.randomUUID().slice(0, 6)}`;
}
