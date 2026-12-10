import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

type PromotionValues = Omit<typeof tables.promotions.$inferInsert, 'organizationId' | 'id'>;
const P = tables.promotions;
const T = tables.promotionTargets;

/** Promotions, their targets and their unit counters. */
export class PromotionRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  list() {
    return this.db.select().from(P).where(and(eq(P.organizationId, this.org), sql`${P.status} <> 'archived'`)).orderBy(desc(P.createdAt));
  }

  async get(id: string, opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(P).where(and(eq(P.id, id), eq(P.organizationId, this.org)));
    const [row] = opts.lock ? await q.for('update') : await q;
    return row ?? null;
  }

  /** Targets with display names, for one or many promotions. */
  targets(promotionIds: string[]) {
    if (!promotionIds.length) return Promise.resolve([]);
    return this.db
      .select({
        promotionId: T.promotionId, productId: T.productId, categoryId: T.categoryId, optionId: T.optionId,
        productName: tables.products.name, sku: tables.products.sku, categoryName: tables.categories.name, optionName: tables.options.name, optionGroupName: tables.optionGroups.name,
      })
      .from(T)
      .leftJoin(tables.products, eq(tables.products.id, T.productId))
      .leftJoin(tables.categories, eq(tables.categories.id, T.categoryId))
      .leftJoin(tables.options, eq(tables.options.id, T.optionId))
      .leftJoin(tables.optionGroups, eq(tables.optionGroups.id, tables.options.groupId))
      .where(and(eq(T.organizationId, this.org), inArray(T.promotionId, promotionIds)));
  }

  async insert(values: PromotionValues) {
    const [row] = await this.db.insert(P).values({ ...values, organizationId: this.org }).returning();
    return row!;
  }

  async update(id: string, values: Partial<PromotionValues>) {
    const [row] = await this.db.update(P).set(values).where(and(eq(P.id, id), eq(P.organizationId, this.org))).returning();
    return row ?? null;
  }

  async replaceTargets(promotionId: string, productIds: string[], categoryIds: string[], optionIds: string[] = []) {
    await this.db.delete(T).where(and(eq(T.promotionId, promotionId), eq(T.organizationId, this.org)));
    const rows = [
      ...productIds.map((productId) => ({ productId, categoryId: null, optionId: null })),
      ...categoryIds.map((categoryId) => ({ productId: null, categoryId, optionId: null })),
      ...optionIds.map((optionId) => ({ productId: null, categoryId: null, optionId })),
    ];
    if (rows.length) await this.db.insert(T).values(rows.map((r) => ({ ...r, promotionId, organizationId: this.org })));
  }

  async existingProducts(ids: string[]) {
    if (!ids.length) return new Set<string>();
    const rows = await this.db.select({ id: tables.products.id }).from(tables.products).where(and(eq(tables.products.organizationId, this.org), inArray(tables.products.id, ids)));
    return new Set(rows.map((r) => r.id));
  }

  async existingOptions(ids: string[]) {
    if (!ids.length) return new Set<string>();
    const rows = await this.db.select({ id: tables.options.id }).from(tables.options).where(and(eq(tables.options.organizationId, this.org), inArray(tables.options.id, ids)));
    return new Set(rows.map((r) => r.id));
  }

  async existingCategories(ids: string[]) {
    if (!ids.length) return new Set<string>();
    const rows = await this.db.select({ id: tables.categories.id }).from(tables.categories).where(and(eq(tables.categories.organizationId, this.org), inArray(tables.categories.id, ids)));
    return new Set(rows.map((r) => r.id));
  }

  /**
   * Promotions that apply on a business day and still have units. With `lock`, rows are locked in
   * id order (inside the sale's transaction) so concurrent sales cannot oversell a limit.
   */
  async activeOn(date: string, opts: { lock?: boolean } = {}) {
    const q = this.db
      .select()
      .from(P)
      .where(
        and(
          eq(P.organizationId, this.org),
          eq(P.status, 'active'),
          or(isNull(P.startsOn), lte(P.startsOn, date)),
          or(isNull(P.endsOn), gte(P.endsOn, date)),
          or(isNull(P.maxTotalUnits), sql`${P.unitsUsed} < ${P.maxTotalUnits}`),
        ),
      )
      .orderBy(asc(P.id));
    return opts.lock ? q.for('update') : q;
  }

  async addUnitsUsed(id: string, units: string) {
    await this.db.update(P).set({ unitsUsed: sql`${P.unitsUsed} + ${units}::numeric` }).where(and(eq(P.id, id), eq(P.organizationId, this.org)));
  }

  /** A promotion that has been used on a sale is kept for history: archived instead of deleted. */
  async usedOnSales(id: string) {
    const [row] = await this.db.select({ n: sql<number>`count(*)::int` }).from(tables.saleLines).where(and(eq(tables.saleLines.organizationId, this.org), eq(tables.saleLines.promotionId, id)));
    return (row?.n ?? 0) > 0;
  }
}
