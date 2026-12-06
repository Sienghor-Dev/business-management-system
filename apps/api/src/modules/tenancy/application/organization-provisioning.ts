import type { DbExecutor } from '@bms/database';
import type { RequestMeta } from '../../../shared/context';
import { slugify } from '../domain/limits';
import { OrganizationProvisioningRepository } from '../infrastructure/organization-repository';
import { DEFAULT_THEME } from './organization-service';

const DEFAULT_UNITS = [
  { code: 'pcs', name: 'Piece', allowFraction: false },
  { code: 'box', name: 'Box', allowFraction: false },
  { code: 'pack', name: 'Pack', allowFraction: false },
  { code: 'kg', name: 'Kilogram', allowFraction: true },
  { code: 'l', name: 'Litre', allowFraction: true },
];

/**
 * Tenancy's part of creating a business (implements onboarding's `OrganizationProvisioning` port).
 * Runs inside the onboarding transaction; it does not know about roles or plans (audit F-16).
 */
export const organizationProvisioning = {
  async createOrganization(tx: DbExecutor, input: { name: string; createdBy: string }) {
    const repo = new OrganizationProvisioningRepository(tx);
    const organization = await repo.insertOrganization({ name: input.name, slug: slugify(input.name), createdBy: input.createdBy }, DEFAULT_THEME);
    const location = await repo.insertLocation({ organizationId: organization.id, name: 'Main Store', code: 'MAIN', isDefault: true });
    return { organization, location };
  },

  async addOwner(tx: DbExecutor, organizationId: string, userId: string, ownerRoleId: string) {
    const member = await new OrganizationProvisioningRepository(tx).insertOwner(organizationId, userId, ownerRoleId);
    return { memberId: member.id };
  },

  async installDefaultUnits(tx: DbExecutor, organizationId: string) {
    await new OrganizationProvisioningRepository(tx).insertUnits(organizationId, DEFAULT_UNITS);
  },

  async recordRegistration(tx: DbExecutor, input: { organizationId: string; actorUserId: string; name: string; meta: RequestMeta }) {
    await new OrganizationProvisioningRepository(tx).insertAuditLog({
      organizationId: input.organizationId,
      actorUserId: input.actorUserId,
      action: 'organization.created',
      entityType: 'organization',
      entityId: input.organizationId,
      summary: `Business "${input.name}" registered`,
      requestId: input.meta.requestId,
      ipAddress: input.meta.ipAddress,
      userAgent: input.meta.userAgent,
    });
  },
};
