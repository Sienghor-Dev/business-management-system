import type { tables, Database, DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError } from '@bms/shared';
import type { ThemeSettings } from '@bms/contracts';
import { audit, diff } from '../../../shared/audit';
import type { RequestMeta, ServiceScope } from '../../../shared/context';
import { can } from '../../../shared/context';
import { installBaseRoles } from '../../access-control/infrastructure/role-provisioning';
import { SubscriptionService } from '../../subscriptions/application/subscription-service';
import { assertWithinLimit, slugify } from '../domain/limits';
import { OrganizationProvisioningRepository, OrganizationRepository } from '../infrastructure/organization-repository';

const DEFAULT_UNITS = [
  { code: 'pcs', name: 'Piece', allowFraction: false },
  { code: 'box', name: 'Box', allowFraction: false },
  { code: 'pack', name: 'Pack', allowFraction: false },
  { code: 'kg', name: 'Kilogram', allowFraction: true },
  { code: 'l', name: 'Litre', allowFraction: true },
];

export const DEFAULT_THEME: ThemeSettings = { primary: '#4f46e5', accent: '#0ea5e9', neutral: 'slate', radius: 'default', density: 'comfortable' };

/** Create a business with its owner, default roles, location, units and the free plan — atomically. */
export async function createOrganization(db: Database, owner: { id: string }, input: { name: string }, meta: RequestMeta) {
  return db.transaction(async (tx) => {
    const repo = new OrganizationProvisioningRepository(tx);
    const org = await repo.insertOrganization({ name: input.name, slug: slugify(input.name), createdBy: owner.id }, DEFAULT_THEME);
    const location = await repo.insertLocation({ organizationId: org.id, name: 'Main Store', code: 'MAIN', isDefault: true });
    const roleIds = await installBaseRoles(tx, org.id);
    const member = await repo.insertOwner(org.id, owner.id, roleIds.get('owner')!);
    await repo.insertUnits(org.id, DEFAULT_UNITS);
    await new SubscriptionService(db).assignDefaultPlan(tx, org.id, { userId: owner.id });
    await repo.insertAuditLog({
      organizationId: org.id,
      actorUserId: owner.id,
      action: 'organization.created',
      entityType: 'organization',
      entityId: org.id,
      summary: `Business "${input.name}" registered`,
      requestId: meta.requestId,
      ipAddress: meta.ipAddress,
      userAgent: meta.userAgent,
    });
    return { organization: org, location, memberId: member.id };
  });
}

export class OrganizationService {
  constructor(private readonly scope: ServiceScope) {}

  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new OrganizationRepository(db, this.orgId);
  }

  /** Pass the open transaction when called inside one (never read via a second connection mid-transaction). */
  async getProfile(executor: DbExecutor = this.scope.db) {
    const repo = this.repo(executor);
    const [org, settings] = await Promise.all([repo.organization(), repo.settings()]);
    return { organization: org, settings: { ...settings!, theme: settings?.theme ?? DEFAULT_THEME } };
  }

  async completeOnboarding(input: {
    legalName?: string | null; taxId?: string | null; phone?: string | null; address?: string | null;
    baseCurrency: string; timezone: string; locationName: string; industry?: string | null;
  }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const org = await repo.organization({ lock: true });
      if (org.onboardingCompletedAt) throw new BusinessRuleError('Onboarding has already been completed');
      // Base currency and timezone can only be chosen before any transaction exists (audit F-17):
      // amounts are stored in the base currency and business dates follow the timezone.
      if ((input.baseCurrency !== org.baseCurrency || input.timezone !== org.timezone) && (await repo.hasTransactions())) {
        throw new BusinessRuleError(input.baseCurrency !== org.baseCurrency ? 'Base currency cannot change after transactions exist' : 'The timezone cannot change after transactions exist, because it decides which business day each transaction belongs to');
      }
      await repo.updateOrganization({
          legalName: input.legalName ?? null,
          taxId: input.taxId ?? null,
          phone: input.phone ?? null,
          address: input.address ?? null,
          industry: input.industry ?? null,
          baseCurrency: input.baseCurrency,
          timezone: input.timezone,
          onboardingCompletedAt: new Date(),
        });
      await repo.renameDefaultLocation(input.locationName);
      await repo.setProductCurrency(input.baseCurrency);
      await audit(tx, this.scope, { action: 'organization.onboarded', entityType: 'organization', entityId: this.orgId, summary: 'Business setup completed' });
      return this.getProfile(tx);
    });
  }

  async updateProfile(input: Partial<typeof tables.organizations.$inferInsert>) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const before = await repo.organization();
      const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      for (const [field, label] of [['baseCurrency', 'Base currency'], ['timezone', 'The timezone']] as const) {
        if (patch[field] !== undefined && patch[field] !== before[field] && (await repo.hasTransactions())) {
          throw new BusinessRuleError(`${label} cannot change after transactions exist (business dates and amounts already recorded depend on it)`);
        }
      }
      if (Object.keys(patch).length) await repo.updateOrganization(patch);
      await audit(tx, this.scope, { action: 'organization.updated', entityType: 'organization', entityId: this.orgId, summary: 'Business profile updated', changes: diff(before, patch) });
      return this.getProfile(tx);
    });
  }

  async updateSettings(input: { allowNegativeStock?: boolean; receiptHeader?: string | null; receiptFooter?: string | null; lowStockNotifications?: boolean }) {
    if (input.allowNegativeStock !== undefined && !can(this.scope.tenant, 'stock.settings')) {
      throw new BusinessRuleError('Changing the negative stock policy requires the "stock.settings" permission');
    }
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const before = await repo.settings();
      const patch = Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined));
      if (Object.keys(patch).length) await repo.updateSettings(patch);
      await audit(tx, this.scope, {
        action: input.allowNegativeStock !== undefined ? 'settings.negative_stock_policy' : 'settings.updated',
        entityType: 'organization_settings',
        entityId: this.orgId,
        summary: input.allowNegativeStock !== undefined ? `Negative stock ${input.allowNegativeStock ? 'allowed' : 'prevented'}` : 'Settings updated',
        changes: diff(before as unknown as Record<string, unknown>, patch),
      });
      return this.getProfile(tx);
    });
  }

  async updateTheme(theme: ThemeSettings) {
    return this.scope.db.transaction(async (tx) => {
      await this.repo(tx).updateSettings({ theme });
      await audit(tx, this.scope, { action: 'settings.theme', entityType: 'organization_settings', entityId: this.orgId, summary: 'Branding theme updated', changes: { theme } });
      return theme;
    });
  }

  // Locations ---------------------------------------------------------------
  listLocations() {
    return this.repo().locations();
  }

  async createLocation(input: { name: string; code: string; type: 'store' | 'warehouse'; address?: string | null; active: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      assertWithinLimit(this.scope.tenant, 'locations.max', await repo.activeLocationCount());
      const row = await repo.insertLocation({ ...input, code: input.code.toUpperCase() });
      await audit(tx, this.scope, { action: 'location.created', entityType: 'location', entityId: row.id, summary: `Location "${row.name}" created` });
      return row;
    });
  }

  async updateLocation(id: string, input: { name?: string; code?: string; type?: 'store' | 'warehouse'; address?: string | null; active?: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const loc = await repo.findLocation(id);
      if (!loc) throw new NotFoundError('Location');
      if (input.active === false && loc.isDefault) throw new BusinessRuleError('The default location cannot be deactivated');
      if (input.active === true && !loc.active) {
        assertWithinLimit(this.scope.tenant, 'locations.max', await repo.activeLocationCount());
      }
      const row = await repo.updateLocation(id, { ...input, ...(input.code ? { code: input.code.toUpperCase() } : {}) });
      await audit(tx, this.scope, { action: 'location.updated', entityType: 'location', entityId: id, summary: `Location "${row.name}" updated`, changes: diff(loc, input) });
      return row;
    });
  }
}

/** The organization's default location, or a specific active one. */
export async function resolveLocation(db: DbExecutor, organizationId: string, locationId?: string | null) {
  const repo = new OrganizationRepository(db, organizationId);
  const loc = locationId ? await repo.findLocation(locationId) : await repo.defaultLocation();
  if (!loc) throw new NotFoundError('Location');
  if (!loc.active) throw new BusinessRuleError(`Location "${loc.name}" is inactive`);
  return loc;
}
