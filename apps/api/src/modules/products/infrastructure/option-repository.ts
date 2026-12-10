import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';
import { rowsOf } from '../../../shared/sequences';

const { optionGroups, options, productOptionGroups } = tables;

export interface OptionRow { id: string; groupId: string; name: string; priceDelta: string; isDefault: boolean; active: boolean; sortOrder: number; taxCodeId: string | null }
export interface GroupRow { id: string; name: string; minSelect: number; maxSelect: number; active: boolean }

/** Item options (Advanced POS): option groups, their options, and which products offer them. */
export class OptionRepository extends TenantRepository {
  async groups(ids?: string[]) {
    if (ids && !ids.length) return [] as GroupRow[];
    return this.db
      .select({ id: optionGroups.id, name: optionGroups.name, minSelect: optionGroups.minSelect, maxSelect: optionGroups.maxSelect, active: optionGroups.active })
      .from(optionGroups)
      .where(and(eq(optionGroups.organizationId, this.organizationId), ids ? inArray(optionGroups.id, ids) : undefined))
      .orderBy(asc(sql`lower(${optionGroups.name})`));
  }

  async findGroup(id: string) {
    return (await this.groups([id]))[0] ?? null;
  }

  async optionsOf(groupIds: string[]): Promise<OptionRow[]> {
    if (!groupIds.length) return [];
    return this.db
      .select({ id: options.id, groupId: options.groupId, name: options.name, priceDelta: options.priceDelta, isDefault: options.isDefault, active: options.active, sortOrder: options.sortOrder, taxCodeId: options.taxCodeId })
      .from(options)
      .where(and(eq(options.organizationId, this.organizationId), inArray(options.groupId, groupIds)))
      .orderBy(asc(options.groupId), asc(options.sortOrder));
  }

  async productCounts() {
    const rows = rowsOf<{ group_id: string; n: number }>(
      await this.db.execute(sql`
        SELECT pog.group_id, count(*)::int AS n FROM product_option_groups pog
        JOIN products p ON p.id = pog.product_id AND p.status = 'active'
        WHERE pog.organization_id = ${this.organizationId} GROUP BY pog.group_id`),
    );
    return new Map(rows.map((r) => [r.group_id, r.n]));
  }

  async insertGroup(v: { name: string; minSelect: number; maxSelect: number; active: boolean }) {
    const [row] = await this.db.insert(optionGroups).values({ ...v, organizationId: this.organizationId }).returning({ id: optionGroups.id });
    return row!.id;
  }

  async updateGroup(id: string, v: { name: string; minSelect: number; maxSelect: number; active: boolean }) {
    await this.db.update(optionGroups).set(v).where(and(eq(optionGroups.id, id), eq(optionGroups.organizationId, this.organizationId)));
  }

  /** Replace the group's options: listed ones are kept (by id) or added, in order; the rest are removed. */
  async replaceOptions(groupId: string, list: { id?: string; name: string; priceDelta: string; isDefault: boolean; active: boolean; taxCodeId?: string | null }[]) {
    const keep = list.map((o) => o.id).filter((x): x is string => !!x);
    await this.db
      .delete(options)
      .where(and(eq(options.groupId, groupId), eq(options.organizationId, this.organizationId), keep.length ? notInArray(options.id, keep) : undefined));
    for (const [i, o] of list.entries()) {
      const values = { name: o.name, priceDelta: o.priceDelta, isDefault: o.isDefault, active: o.active, sortOrder: i, taxCodeId: o.taxCodeId ?? null };
      if (o.id) await this.db.update(options).set(values).where(and(eq(options.id, o.id), eq(options.groupId, groupId), eq(options.organizationId, this.organizationId)));
      else await this.db.insert(options).values({ ...values, groupId, organizationId: this.organizationId });
    }
  }

  async deleteGroup(id: string) {
    const r = await this.db.delete(optionGroups).where(and(eq(optionGroups.id, id), eq(optionGroups.organizationId, this.organizationId))).returning({ id: optionGroups.id });
    return r.length > 0;
  }

  async findProduct(id: string) {
    const [p] = await this.db
      .select({ id: tables.products.id, name: tables.products.name, hasVariants: tables.products.hasVariants })
      .from(tables.products)
      .where(and(eq(tables.products.id, id), eq(tables.products.organizationId, this.organizationId)));
    return p ?? null;
  }

  async productsWithGroups() {
    const rows = await this.db.selectDistinct({ id: productOptionGroups.productId }).from(productOptionGroups).where(eq(productOptionGroups.organizationId, this.organizationId));
    return rows.map((r) => r.id);
  }

  /** Group ids per product, in the product's order. */
  async groupIdsFor(productIds: string[]) {
    const m = new Map<string, string[]>();
    if (!productIds.length) return m;
    const rows = await this.db
      .select({ productId: productOptionGroups.productId, groupId: productOptionGroups.groupId })
      .from(productOptionGroups)
      .where(and(eq(productOptionGroups.organizationId, this.organizationId), inArray(productOptionGroups.productId, productIds)))
      .orderBy(asc(productOptionGroups.productId), asc(productOptionGroups.sortOrder));
    for (const r of rows) m.set(r.productId, [...(m.get(r.productId) ?? []), r.groupId]);
    return m;
  }

  async setProductGroups(productId: string, groupIds: string[]) {
    await this.db.delete(productOptionGroups).where(and(eq(productOptionGroups.productId, productId), eq(productOptionGroups.organizationId, this.organizationId)));
    if (groupIds.length) await this.db.insert(productOptionGroups).values(groupIds.map((groupId, i) => ({ organizationId: this.organizationId, productId, groupId, sortOrder: i })));
  }

  /** Sellable products in a category or its sub-categories (variants follow their parent's category). */
  async productsInCategory(categoryId: string) {
    const rows = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        WITH RECURSIVE tree AS (
          SELECT id FROM categories WHERE id = ${categoryId} AND organization_id = ${this.organizationId}
          UNION ALL SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id
        )
        SELECT p.id FROM products p LEFT JOIN products parent ON parent.id = p.parent_id
        WHERE p.organization_id = ${this.organizationId} AND NOT p.has_variants
          AND coalesce(p.category_id, parent.category_id) IN (SELECT id FROM tree)`),
    );
    return rows.map((r) => r.id);
  }

  /** Add the group last on each product that does not offer it yet. */
  async attachToProducts(groupId: string, productIds: string[]) {
    if (!productIds.length) return 0;
    const r = await this.db.execute(sql`
      INSERT INTO product_option_groups (organization_id, product_id, group_id, sort_order)
      SELECT ${this.organizationId}, p.id, ${groupId},
             coalesce((SELECT max(sort_order) + 1 FROM product_option_groups x WHERE x.product_id = p.id), 0)
      FROM products p WHERE p.organization_id = ${this.organizationId} AND p.id IN (${sql.join(productIds.map((id) => sql`${id}::uuid`), sql`, `)})
      ON CONFLICT DO NOTHING
      RETURNING product_id`);
    return rowsOf(r).length;
  }
}
