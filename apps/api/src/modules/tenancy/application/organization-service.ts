import type { tables, DbExecutor } from '@bms/database';
import { BusinessRuleError, FeatureLockedError, ForbiddenError, NotFoundError, ValidationError, currencyDecimals, dec, toBusinessDate } from '@bms/shared';
import type { ThemeSettings } from '@bms/contracts';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { can, hasFeature } from '../../../shared/context';
import { assertWithinLimit } from '../domain/limits';
import { OrganizationRepository } from '../infrastructure/organization-repository';

export const DEFAULT_THEME: ThemeSettings = { primary: '#4f46e5', accent: '#0ea5e9', neutral: 'slate', radius: 'default', density: 'comfortable' };

/** The business and its settings (theme defaulted) for a signed-in member's UI context. */
export async function organizationContext(db: DbExecutor, organizationId: string) {
  const repo = new OrganizationRepository(db, organizationId);
  const [organization, settings] = await Promise.all([repo.organization(), repo.settings()]);
  return { organization, settings, theme: settings?.theme ?? DEFAULT_THEME };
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

  /** What switching the base currency to `currency` would do, or why it is not possible. */
  async baseCurrencyPreview(currency: string, db: DbExecutor = this.scope.db) {
    const repo = this.repo(db);
    const org = await repo.organization();
    const blocker = await repo.currencyLockingActivity();
    const converts = await repo.baseCurrencyAmounts();
    const reason =
      currency === org.baseCurrency ? `The base currency is already ${currency}`
      : blocker ? `The base currency is fixed because ${blocker} already exist: every recorded amount is in ${org.baseCurrency}. Changing it after trading starts needs a period cut-over agreed with your accountant.`
      : null;
    return { from: org.baseCurrency, to: currency, allowed: !reason, reason, needsRate: Object.values(converts).some((n) => n > 0), converts };
  }

  /**
   * Switch the base currency before any activity exists. Stored amounts (prices, approval limits, credit
   * limits, an opening-balance draft) are converted at the rate given as "1 fromCurrency = rate toCurrency",
   * which must name the old and new currencies in either order; the rate is also saved for the POS.
   */
  async changeBaseCurrency(input: { currency: string; rate?: { fromCurrency: string; toCurrency: string; rate: string } }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const org = await repo.organization({ lock: true });
      const preview = await this.baseCurrencyPreview(input.currency, tx);
      if (!preview.allowed) throw new BusinessRuleError(preview.reason!);
      const from = org.baseCurrency, to = input.currency;
      const r = input.rate;
      if (r) {
        const pair = [r.fromCurrency, r.toCurrency].sort().join('/');
        if (pair !== [from, to].sort().join('/')) throw new ValidationError(`Give the rate between ${from} and ${to}`, [{ path: 'rate', message: `Use ${from} and ${to}` }]);
        if (dec(r.rate).lte(0)) throw new ValidationError('The rate must be greater than zero', [{ path: 'rate.rate', message: 'Must be greater than zero' }]);
      } else if (preview.needsRate) {
        throw new ValidationError(`An exchange rate is needed to convert existing prices and limits from ${from} to ${to}`, [{ path: 'rate', message: 'Required' }]);
      }
      // new amount = old × num ÷ den. "1 USD = 4,100 KHR" converts KHR→USD as ÷ 4,100 and USD→KHR as × 4,100.
      const [num, den] = !r ? ['1', '1'] : r.fromCurrency === to ? ['1', r.rate] : [r.rate, '1'];
      await repo.rebaseAmounts(from, to, num, den, currencyDecimals(to));
      await repo.updateOrganization({ baseCurrency: to });
      if (r) await repo.saveExchangeRate({ ...r, rateDate: toBusinessDate(new Date(), org.timezone), createdBy: this.scope.tenant.userId });
      const c = preview.converts;
      await audit(tx, this.scope, {
        action: 'organization.base_currency_changed', entityType: 'organization', entityId: this.orgId,
        summary: `Base currency changed from ${from} to ${to}${r ? ` at 1 ${r.fromCurrency} = ${r.rate} ${r.toCurrency}` : ''}`,
        changes: { from, to, rate: r ?? null, converted: c },
      });
      return { ...(await this.getProfile(tx)), converted: c };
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

  async updateSettings(input: {
    allowNegativeStock?: boolean; receiptHeader?: string | null; receiptFooter?: string | null; lowStockNotifications?: boolean;
    serviceChargePercent?: string; serviceChargeScope?: 'bills' | 'all'; tipsEnabled?: boolean; hiddenMenus?: string[];
  }) {
    if (input.allowNegativeStock !== undefined && !can(this.scope.tenant, 'stock.settings')) {
      throw new BusinessRuleError('Changing the negative stock policy requires the "stock.settings" permission');
    }
    if (input.hiddenMenus !== undefined && !can(this.scope.tenant, 'settings.manage')) {
      throw new ForbiddenError('Changing the menu requires the "settings.manage" permission');
    }
    // Service charge and tips belong to tables and open bills (Pro); managers who set up tables change them.
    if (input.serviceChargePercent !== undefined || input.serviceChargeScope !== undefined || input.tipsEnabled !== undefined) {
      if (!hasFeature(this.scope.tenant, 'pos_advanced.tables')) throw new FeatureLockedError('Tables and open bills');
      if (!can(this.scope.tenant, 'tables.manage')) throw new ForbiddenError('Changing service charge and tips requires the "tables.manage" permission');
    }
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const before = await repo.settings();
      const patch = Object.fromEntries(Object.entries({ ...input, hiddenMenus: input.hiddenMenus && [...new Set(input.hiddenMenus)].sort() }).filter(([, v]) => v !== undefined));
      if (Object.keys(patch).length) await repo.updateSettings(patch);
      await audit(tx, this.scope, {
        action: input.allowNegativeStock !== undefined ? 'settings.negative_stock_policy' : 'settings.updated',
        entityType: 'organization_settings',
        entityId: this.orgId,
        summary: input.allowNegativeStock !== undefined ? `Negative stock ${input.allowNegativeStock ? 'allowed' : 'prevented'}` : input.hiddenMenus !== undefined ? 'Menu updated' : 'Settings updated',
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
