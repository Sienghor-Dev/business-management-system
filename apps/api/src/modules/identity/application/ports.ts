import type { Database } from '@bms/database';
import type { RequestMeta } from '../../../shared/context';

/**
 * What registration needs after the account exists: a business owned by that user, with default
 * roles and the free plan, created atomically. Implemented by the onboarding orchestrator and
 * injected by the composition root (audit F-16) — identity does not import tenancy, access control
 * or subscriptions.
 */
export interface BusinessProvisioner {
  provisionBusiness(db: Database, owner: { id: string }, input: { name: string }, meta: RequestMeta): Promise<{ organization: { id: string; name: string } }>;
}
