import type { DbExecutor } from '@bms/database';
import type { RequestMeta } from '../../../shared/context';

/**
 * Ports used by business onboarding (audit F-16). Each is implemented by the module that owns the
 * data — tenancy, access control, subscriptions — and wired in the composition root
 * (`modules/integrations.ts`). This module imports no other module, so registration no longer
 * creates a dependency cycle between them.
 *
 * Every method receives the open transaction: onboarding is one atomic unit of work, and on
 * PGlite/Hyperdrive a read on a second connection inside it would deadlock or see stale data.
 */

/** Tenancy: the business, its default location and units, its owner membership and audit trail. */
export interface OrganizationProvisioning {
  createOrganization(tx: DbExecutor, input: { name: string; createdBy: string }): Promise<{ organization: { id: string; name: string }; location: { id: string } }>;
  addOwner(tx: DbExecutor, organizationId: string, userId: string, ownerRoleId: string): Promise<{ memberId: string }>;
  installDefaultUnits(tx: DbExecutor, organizationId: string): Promise<void>;
  recordRegistration(tx: DbExecutor, input: { organizationId: string; actorUserId: string; name: string; meta: RequestMeta }): Promise<void>;
}

/** Access control: the default role set. Must return the owner role. */
export interface RoleProvisioning {
  installDefaultRoles(tx: DbExecutor, organizationId: string): Promise<{ ownerRoleId: string }>;
}

/** Subscriptions: the default (free) plan for a new business. */
export interface PlanProvisioning {
  activateDefaultPlan(tx: DbExecutor, organizationId: string, actorUserId: string): Promise<void>;
}

export interface OnboardingPorts {
  organizations: OrganizationProvisioning;
  roles: RoleProvisioning;
  plans: PlanProvisioning;
}
