import { and, count, eq } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

type OrgValues = Partial<typeof tables.organizations.$inferInsert>;
type SettingsValues = Partial<typeof tables.organizationSettings.$inferInsert>;
type LocationValues = Omit<typeof tables.locations.$inferInsert, 'organizationId'>;

/** The organization record, its settings and its locations. */
export class OrganizationRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async organization(opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(tables.organizations).where(eq(tables.organizations.id, this.org));
    const [o] = opts.lock ? await q.for('update') : await q;
    return o!;
  }

  async settings() {
    const [s] = await this.db.select().from(tables.organizationSettings).where(eq(tables.organizationSettings.organizationId, this.org));
    return s ?? null;
  }

  async updateOrganization(values: OrgValues) {
    await this.db.update(tables.organizations).set(values).where(eq(tables.organizations.id, this.org));
  }

  async updateSettings(values: SettingsValues) {
    await this.db.update(tables.organizationSettings).set(values).where(eq(tables.organizationSettings.organizationId, this.org));
  }

  /**
   * Whether any monetary or dated activity exists: sales, stock movements (incl. opening stock),
   * journal entries, purchases or expenses. Base currency and timezone are fixed after that (audit F-17).
   */
  async hasTransactions() {
    for (const t of [tables.sales, tables.inventoryMovements, tables.journalEntries, tables.purchases, tables.expenses] as const) {
      const [r] = await this.db.select({ value: count() }).from(t).where(eq(t.organizationId, this.org));
      if ((r?.value ?? 0) > 0) return true;
    }
    return false;
  }

  /** Re-denominate selling prices after the base currency is chosen during onboarding (no transactions exist yet). */
  async setProductCurrency(currency: string) {
    await this.db.update(tables.products).set({ currency }).where(eq(tables.products.organizationId, this.org));
  }

  locations() {
    return this.db.select().from(tables.locations).where(eq(tables.locations.organizationId, this.org)).orderBy(tables.locations.createdAt);
  }

  async findLocation(id: string) {
    const [l] = await this.db.select().from(tables.locations).where(and(eq(tables.locations.id, id), eq(tables.locations.organizationId, this.org)));
    return l ?? null;
  }

  async defaultLocation() {
    const [l] = await this.db.select().from(tables.locations).where(and(eq(tables.locations.organizationId, this.org), eq(tables.locations.isDefault, true))).limit(1);
    return l ?? null;
  }

  async activeLocationCount() {
    const [r] = await this.db.select({ value: count() }).from(tables.locations).where(and(eq(tables.locations.organizationId, this.org), eq(tables.locations.active, true)));
    return r?.value ?? 0;
  }

  async insertLocation(values: LocationValues) {
    const [l] = await this.db.insert(tables.locations).values({ ...values, organizationId: this.org }).returning();
    return l!;
  }

  async updateLocation(id: string, values: Partial<LocationValues>) {
    const [l] = await this.db.update(tables.locations).set(values).where(and(eq(tables.locations.id, id), eq(tables.locations.organizationId, this.org))).returning();
    return l!;
  }

  async renameDefaultLocation(name: string) {
    await this.db.update(tables.locations).set({ name }).where(and(eq(tables.locations.organizationId, this.org), eq(tables.locations.isDefault, true)));
  }
}

/** Writes that create a new business (before any tenant context exists). */
export class OrganizationProvisioningRepository {
  constructor(private readonly db: DbExecutor) {}

  async insertOrganization(values: { name: string; slug: string; createdBy: string }, theme: unknown) {
    const [org] = await this.db.insert(tables.organizations).values(values).returning();
    await this.db.insert(tables.organizationSettings).values({ organizationId: org!.id, theme: theme as never });
    return org!;
  }

  async insertLocation(values: typeof tables.locations.$inferInsert) {
    const [l] = await this.db.insert(tables.locations).values(values).returning();
    return l!;
  }

  async insertOwner(organizationId: string, userId: string, ownerRoleId: string) {
    const [m] = await this.db.insert(tables.organizationMembers).values({ organizationId, userId, isOwner: true, preferences: { colorMode: 'system' } }).returning();
    await this.db.insert(tables.memberRoles).values({ memberId: m!.id, roleId: ownerRoleId });
    return m!;
  }

  async insertUnits(organizationId: string, units: { code: string; name: string; allowFraction: boolean }[]) {
    await this.db.insert(tables.units).values(units.map((u) => ({ ...u, organizationId })));
  }

  async insertAuditLog(values: typeof tables.auditLogs.$inferInsert) {
    await this.db.insert(tables.auditLogs).values(values);
  }
}
