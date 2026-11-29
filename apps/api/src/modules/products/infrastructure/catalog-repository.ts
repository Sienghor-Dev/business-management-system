import { and, asc, eq, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type CategoryValues = { name?: string; parentId?: string | null; description?: string | null; active?: boolean };
type UnitValues = { code?: string; name?: string; allowFraction?: boolean };

/** Product categories (a tree) and units of measure. */
export class CatalogRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async categoriesWithCounts() {
    return rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        SELECT c.id, c.name, c.parent_id, c.description, c.active, c.sort_order,
               (SELECT count(*)::int FROM products p WHERE p.organization_id = c.organization_id AND p.category_id = c.id AND p.status = 'active') AS product_count
        FROM categories c WHERE c.organization_id = ${this.org}
        ORDER BY c.sort_order, lower(c.name)`),
    );
  }

  async findCategory(id: string) {
    const [c] = await this.db.select().from(tables.categories).where(and(eq(tables.categories.id, id), eq(tables.categories.organizationId, this.org)));
    return c ?? null;
  }

  /** Ids of every sub-category below a category. */
  async descendantIds(categoryId: string) {
    const rows = rowsOf<{ id: string }>(
      await this.db.execute(sql`WITH RECURSIVE tree AS (SELECT id FROM categories WHERE organization_id = ${this.org} AND parent_id = ${categoryId}
        UNION ALL SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id) SELECT id FROM tree`),
    );
    return rows.map((r) => r.id);
  }

  /** Category by case-insensitive name under a parent (null = top level). */
  async findCategoryByName(name: string, parentId: string | null) {
    const [row] = rowsOf<{ id: string }>(
      await this.db.execute(sql`SELECT id FROM categories WHERE organization_id = ${this.org} AND lower(name) = ${name.toLowerCase()}
        AND parent_id IS NOT DISTINCT FROM ${parentId}::uuid LIMIT 1`),
    );
    return row?.id ?? null;
  }

  async insertCategory(values: { name: string; parentId: string | null; description?: string | null; active?: boolean }) {
    const [row] = await this.db.insert(tables.categories).values({ ...values, organizationId: this.org }).returning();
    return row!;
  }

  async updateCategory(id: string, values: CategoryValues) {
    const [row] = await this.db.update(tables.categories).set(values).where(and(eq(tables.categories.id, id), eq(tables.categories.organizationId, this.org))).returning();
    return row!;
  }

  units() {
    return this.db.select().from(tables.units).where(eq(tables.units.organizationId, this.org)).orderBy(asc(tables.units.code));
  }

  async findUnit(id: string) {
    const [u] = await this.db.select().from(tables.units).where(and(eq(tables.units.id, id), eq(tables.units.organizationId, this.org)));
    return u ?? null;
  }

  async insertUnit(values: { code: string; name: string; allowFraction: boolean }) {
    const [row] = await this.db.insert(tables.units).values({ ...values, organizationId: this.org }).returning();
    return row!;
  }

  async updateUnit(id: string, values: UnitValues) {
    const [row] = await this.db.update(tables.units).set(values).where(and(eq(tables.units.id, id), eq(tables.units.organizationId, this.org))).returning();
    return row ?? null;
  }

  async taxCodeExists(id: string) {
    const [t] = await this.db.select({ id: tables.taxCodes.id }).from(tables.taxCodes).where(and(eq(tables.taxCodes.id, id), eq(tables.taxCodes.organizationId, this.org)));
    return !!t;
  }
}
