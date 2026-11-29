import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

type Org<T> = Omit<T, 'organizationId'>;

/** Stock documents: counts, transfers and manual stock operations. */
export class StockDocumentRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  // Counts -----------------------------------------------------------------
  async insertCount(values: Org<typeof tables.stockCounts.$inferInsert>) {
    const [c] = await this.db.insert(tables.stockCounts).values({ ...values, organizationId: this.org }).returning();
    return c!;
  }

  /** Active stock-tracked products at a location (optionally within a category subtree) with their current quantity. */
  async countableProducts(locationId: string, categoryId: string | null) {
    const categoryFilter = categoryId
      ? sql`AND p.category_id IN (WITH RECURSIVE tree AS (SELECT id FROM categories WHERE id = ${categoryId} AND organization_id = ${this.org}
          UNION ALL SELECT c.id FROM categories c JOIN tree t ON c.parent_id = t.id) SELECT id FROM tree)`
      : sql``;
    return rowsOf<{ id: string; qty: string }>(
      await this.db.execute(sql`
        SELECT p.id, coalesce(b.quantity, 0)::text AS qty FROM products p
        LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.location_id = ${locationId}
        WHERE p.organization_id = ${this.org} AND p.status = 'active' AND p.product_type = 'stock'
          AND p.track_inventory AND NOT p.has_variants ${categoryFilter}
        ORDER BY p.name`),
    );
  }

  async insertCountLines(countId: string, lines: { productId: string; expectedQuantity: string }[]) {
    await this.db.insert(tables.stockCountLines).values(lines.map((l) => ({ ...l, countId, organizationId: this.org })));
  }

  counts() {
    return this.db
      .select({ count: tables.stockCounts, locationName: tables.locations.name })
      .from(tables.stockCounts)
      .innerJoin(tables.locations, eq(tables.locations.id, tables.stockCounts.locationId))
      .where(eq(tables.stockCounts.organizationId, this.org))
      .orderBy(desc(tables.stockCounts.createdAt))
      .limit(100);
  }

  async countDetail(id: string) {
    const [count] = await this.db
      .select({ count: tables.stockCounts, locationName: tables.locations.name })
      .from(tables.stockCounts)
      .innerJoin(tables.locations, eq(tables.locations.id, tables.stockCounts.locationId))
      .where(and(eq(tables.stockCounts.id, id), eq(tables.stockCounts.organizationId, this.org)));
    if (!count) return null;
    const lines = await this.db
      .select({ line: tables.stockCountLines, name: tables.products.name, sku: tables.products.sku, barcode: tables.products.barcode })
      .from(tables.stockCountLines)
      .innerJoin(tables.products, eq(tables.products.id, tables.stockCountLines.productId))
      .where(and(eq(tables.stockCountLines.organizationId, this.org), eq(tables.stockCountLines.countId, id)))
      .orderBy(asc(tables.products.name));
    return { ...count, lines };
  }

  async lockCount(id: string) {
    const [c] = await this.db.select().from(tables.stockCounts).where(and(eq(tables.stockCounts.id, id), eq(tables.stockCounts.organizationId, this.org))).for('update');
    return c ?? null;
  }

  async updateCount(id: string, values: Partial<typeof tables.stockCounts.$inferInsert>) {
    await this.db.update(tables.stockCounts).set(values).where(and(eq(tables.stockCounts.id, id), eq(tables.stockCounts.organizationId, this.org)));
  }

  countLines(countId: string, productIds?: string[]) {
    const l = tables.stockCountLines;
    return this.db.select().from(l).where(and(eq(l.organizationId, this.org), eq(l.countId, countId), productIds ? inArray(l.productId, productIds) : undefined));
  }

  async updateCountLine(lineId: string, values: Partial<typeof tables.stockCountLines.$inferInsert>) {
    await this.db.update(tables.stockCountLines).set(values).where(and(eq(tables.stockCountLines.id, lineId), eq(tables.stockCountLines.organizationId, this.org)));
  }

  /** Lock and read balances at a location for the given products. */
  async lockQuantities(locationId: string, productIds: string[]) {
    if (!productIds.length) return new Map<string, string>();
    const rows = rowsOf<{ product_id: string; quantity: string }>(
      await this.db.execute(sql`SELECT product_id, quantity::text FROM inventory_balances
        WHERE organization_id = ${this.org} AND location_id = ${locationId}
          AND product_id IN (${sql.join(productIds.map((id) => sql`${id}::uuid`), sql`, `)}) FOR UPDATE`),
    );
    return new Map(rows.map((b) => [b.product_id, b.quantity]));
  }

  // Transfers --------------------------------------------------------------
  async insertTransfer(values: Org<typeof tables.stockTransfers.$inferInsert>, lines: { productId: string; quantity: string; unitCost: string }[] = []) {
    const [t] = await this.db.insert(tables.stockTransfers).values({ ...values, organizationId: this.org }).returning();
    if (lines.length) await this.insertTransferLines(t!.id, lines);
    return t!;
  }

  async insertTransferLines(transferId: string, lines: { productId: string; quantity: string; unitCost: string }[]) {
    await this.db.insert(tables.stockTransferLines).values(lines.map((l) => ({ ...l, transferId, organizationId: this.org })));
  }

  transfers() {
    return this.db.select().from(tables.stockTransfers).where(eq(tables.stockTransfers.organizationId, this.org)).orderBy(desc(tables.stockTransfers.createdAt)).limit(100);
  }

  // Manual operations ------------------------------------------------------
  async insertOperation(values: Org<typeof tables.stockOperations.$inferInsert>) {
    const [op] = await this.db.insert(tables.stockOperations).values({ ...values, organizationId: this.org }).returning();
    return op!;
  }

  async findOperation(id: string) {
    const [op] = await this.db.select().from(tables.stockOperations).where(and(eq(tables.stockOperations.id, id), eq(tables.stockOperations.organizationId, this.org)));
    return op ?? null;
  }
}
