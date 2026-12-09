import { and, asc, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';

export interface ProductListFilter {
  search?: string;
  /** Only these products (e.g. the items on an open bill). */
  ids?: string[];
  categoryId?: string;
  status: 'active' | 'inactive' | 'all';
  stock: 'all' | 'low' | 'out';
  locationId?: string;
  includeVariantParents: boolean;
  /** true: only what the till sells; false: only ingredients and supplies. */
  forSale?: boolean;
  sort?: string;
  order: 'asc' | 'desc';
  limit: number;
  offset: number;
}

const SORTS: Record<string, string> = { name: 'p.name', sku: 'p.sku', price: 'p.selling_price', stock: 'on_hand', updated: 'p.updated_at', created: 'p.created_at' };

export class ProductRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly organizationId: string,
  ) {}

  /** Product list with on-hand stock, using parameterized SQL for the aggregate. */
  async list(f: ProductListFilter) {
    const conds: SQL[] = [sql`p.organization_id = ${this.organizationId}`];
    if (f.status !== 'all') conds.push(sql`p.status = ${f.status}`);
    // Products the system keeps (the service charge) are not listed, except when asked for by id.
    if (!f.ids) conds.push(sql`p.system_key IS NULL`);
    if (f.ids) conds.push(f.ids.length ? sql`p.id IN (${sql.join(f.ids.map((id) => sql`${id}::uuid`), sql`, `)})` : sql`false`);
    if (f.categoryId) {
      conds.push(sql`p.category_id IN (
        WITH RECURSIVE tree AS (SELECT id FROM categories WHERE id = ${f.categoryId} AND organization_id = ${this.organizationId}
          UNION ALL SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id)
        SELECT id FROM tree)`);
    }
    if (!f.includeVariantParents) conds.push(sql`p.has_variants = false`);
    if (f.forSale !== undefined) conds.push(sql`p.for_sale = ${f.forSale}`);
    if (f.search) {
      const like = `%${f.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      conds.push(sql`(p.name ILIKE ${like} OR p.sku ILIKE ${like} OR p.barcode = ${f.search})`);
    }
    const stockCond =
      f.stock === 'out'
        ? sql`AND p.track_inventory AND p.product_type = 'stock' AND NOT p.has_variants AND coalesce(s.on_hand, 0) <= 0`
        : f.stock === 'low'
          ? sql`AND p.track_inventory AND p.product_type = 'stock' AND NOT p.has_variants AND p.min_stock > 0 AND coalesce(s.on_hand, 0) <= p.min_stock`
          : sql``;
    const locationCond = f.locationId ? sql`AND b.location_id = ${f.locationId}` : sql``;
    const sortCol = sql.raw(SORTS[f.sort ?? 'name'] ?? 'p.name');
    const dir = sql.raw(f.order === 'asc' ? 'ASC' : 'DESC');
    const where = sql.join(conds, sql` AND `);
    const rows = rowsOf<Record<string, unknown>>(
      await this.db.execute(sql`
        WITH s AS (
          SELECT b.product_id, sum(b.quantity) AS on_hand, sum(b.total_value) AS stock_value
          FROM inventory_balances b WHERE b.organization_id = ${this.organizationId} ${locationCond}
          GROUP BY b.product_id
        )
        SELECT p.id, p.name, p.sku, p.barcode, p.description, p.product_type, p.selling_price::text, p.currency,
               p.track_inventory, p.for_sale, p.min_stock::text, p.status, p.parent_id, p.has_variants, p.variant_attributes,
               p.category_id, c.name AS category_name, p.unit_id, u.code AS unit_code, p.tax_code_id,
               p.last_purchase_cost::text, p.updated_at, p.created_at,
               coalesce(s.on_hand, 0)::text AS on_hand, coalesce(s.stock_value, 0)::text AS stock_value,
               count(*) OVER()::int AS total_count
        FROM products p
        LEFT JOIN s ON s.product_id = p.id
        LEFT JOIN categories c ON c.id = p.category_id
        LEFT JOIN units u ON u.id = p.unit_id
        WHERE ${where} ${stockCond}
        ORDER BY ${sortCol} ${dir}, p.id
        LIMIT ${f.limit} OFFSET ${f.offset}
      `),
    );
    const total = rows.length ? Number(rows[0]!.total_count) : 0;
    return { rows: rows.map(mapProductRow), total };
  }

  async findById(id: string) {
    const [row] = await this.db
      .select()
      .from(tables.products)
      .where(and(eq(tables.products.id, id), eq(tables.products.organizationId, this.organizationId)))
      .limit(1);
    return row ?? null;
  }

  async balances(productId: string) {
    return this.db
      .select({
        locationId: tables.inventoryBalances.locationId,
        locationName: tables.locations.name,
        quantity: tables.inventoryBalances.quantity,
        averageCost: tables.inventoryBalances.averageCost,
        totalValue: tables.inventoryBalances.totalValue,
      })
      .from(tables.inventoryBalances)
      .innerJoin(tables.locations, eq(tables.locations.id, tables.inventoryBalances.locationId))
      .where(and(eq(tables.inventoryBalances.productId, productId), eq(tables.inventoryBalances.organizationId, this.organizationId)))
      .orderBy(asc(tables.locations.name));
  }

  async variants(parentId: string) {
    return this.db
      .select()
      .from(tables.products)
      .where(and(eq(tables.products.parentId, parentId), eq(tables.products.organizationId, this.organizationId)))
      .orderBy(asc(tables.products.name));
  }

  async hasMovements(productId: string) {
    const r = rowsOf<{ n: number }>(await this.db.execute(sql`SELECT count(*)::int AS n FROM inventory_movements WHERE organization_id = ${this.organizationId} AND product_id = ${productId}`));
    return (r[0]?.n ?? 0) > 0;
  }

  /** Total quantity on hand across locations. */
  async onHand(productId: string) {
    const r = rowsOf<{ qty: string }>(await this.db.execute(sql`SELECT coalesce(sum(quantity),0)::text AS qty FROM inventory_balances WHERE organization_id = ${this.organizationId} AND product_id = ${productId}`));
    return r[0]?.qty ?? '0';
  }

  async setVariantsStatus(parentId: string, status: 'active' | 'inactive') {
    await this.db.update(tables.products).set({ status }).where(and(eq(tables.products.parentId, parentId), eq(tables.products.organizationId, this.organizationId)));
  }

  /** Existing products by SKU (case-insensitive). */
  findBySkus(skus: string[]) {
    if (!skus.length) return Promise.resolve([] as { id: string; sku: string; hasVariants: boolean }[]);
    return this.db
      .select({ id: tables.products.id, sku: tables.products.sku, hasVariants: tables.products.hasVariants })
      .from(tables.products)
      .where(and(eq(tables.products.organizationId, this.organizationId), inArray(sql`lower(${tables.products.sku})`, skus.map((s) => s.toLowerCase()))));
  }

  async count() {
    const r = rowsOf<{ n: number }>(await this.db.execute(sql`SELECT count(*)::int AS n FROM products WHERE organization_id = ${this.organizationId}`));
    return r[0]?.n ?? 0;
  }

  async insert(values: Omit<typeof tables.products.$inferInsert, 'organizationId'>) {
    const [row] = await this.db.insert(tables.products).values({ ...values, organizationId: this.organizationId }).returning();
    return row!;
  }

  async update(id: string, values: Partial<typeof tables.products.$inferInsert>) {
    const [row] = await this.db
      .update(tables.products)
      .set(values)
      .where(and(eq(tables.products.id, id), eq(tables.products.organizationId, this.organizationId)))
      .returning();
    return row!;
  }
}

export function mapProductRow(r: Record<string, unknown>) {
  return {
    id: r.id as string,
    name: r.name as string,
    sku: r.sku as string,
    barcode: r.barcode as string | null,
    description: r.description as string | null,
    productType: r.product_type as 'stock' | 'service',
    sellingPrice: r.selling_price as string,
    currency: r.currency as string,
    trackInventory: r.track_inventory as boolean,
    forSale: r.for_sale as boolean,
    minStock: r.min_stock as string,
    status: r.status as string,
    parentId: r.parent_id as string | null,
    hasVariants: r.has_variants as boolean,
    variantAttributes: r.variant_attributes as Record<string, string> | null,
    categoryId: r.category_id as string | null,
    categoryName: r.category_name as string | null,
    unitId: r.unit_id as string | null,
    unitCode: r.unit_code as string | null,
    taxCodeId: r.tax_code_id as string | null,
    lastPurchaseCost: r.last_purchase_cost as string | null,
    onHand: r.on_hand as string,
    stockValue: r.stock_value as string,
    updatedAt: r.updated_at,
    createdAt: r.created_at,
  };
}
