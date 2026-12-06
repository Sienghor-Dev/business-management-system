import type { Database } from '@bms/database';
import { BusinessRuleError } from '@bms/shared';
import type { RequestMeta } from '../../../shared/context';
import type { OnboardingPorts } from './ports';

export interface ProvisionedBusiness {
  organization: { id: string; name: string };
  location: { id: string };
  memberId: string;
}

/**
 * Application-level orchestrator for creating a business (audit F-16): the business, its default
 * location, default roles, the owner's membership with the owner role, default units, the free plan
 * and the audit record — in ONE transaction, so a failure at any step leaves nothing behind.
 *
 * It depends only on ports; the composition root supplies the tenancy, access-control and
 * subscriptions implementations.
 */
export class BusinessOnboarding {
  constructor(private readonly ports: OnboardingPorts) {}

  async provisionBusiness(db: Database, owner: { id: string }, input: { name: string }, meta: RequestMeta): Promise<ProvisionedBusiness> {
    const { organizations, roles, plans } = this.ports;
    return db.transaction(async (tx) => {
      const { organization, location } = await organizations.createOrganization(tx, { name: input.name, createdBy: owner.id });
      const { ownerRoleId } = await roles.installDefaultRoles(tx, organization.id);
      if (!ownerRoleId) throw new BusinessRuleError('The default role set has no owner role');
      const { memberId } = await organizations.addOwner(tx, organization.id, owner.id, ownerRoleId);
      await organizations.installDefaultUnits(tx, organization.id);
      await plans.activateDefaultPlan(tx, organization.id, owner.id);
      await organizations.recordRegistration(tx, { organizationId: organization.id, actorUserId: owner.id, name: input.name, meta });
      return { organization: { id: organization.id, name: organization.name }, location: { id: location.id }, memberId };
    });
  }
}
