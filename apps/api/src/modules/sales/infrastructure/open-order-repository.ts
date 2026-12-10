import { and, asc, desc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';
import { rowsOf } from '../../../shared/sequences';

const { diningTables, openOrders, openOrderLines } = tables;

export interface TableRow {
  id: string; locationId: string; name: string; area: string; sortOrder: number; active: boolean;
  posX: number | null; posY: number | null; width: number; height: number; shape: 'square' | 'round'; seats: number | null;
}
export interface OrderRow {
  id: string; locationId: string; tableId: string | null; tableName: string | null; name: string | null; status: 'open' | 'paid' | 'cancelled' | 'merged';
  version: number; total: string; itemCount: string; openedBy: string; createdAt: Date; updatedAt: Date; closedAt: Date | null; cancelReason: string | null;
}
export interface OrderLineRow {
  id: string; sortOrder: number; productId: string; quantity: string; optionIds: string[]; note: string | null; discountAmount: string; discountPercent: string | null;
}
export interface NewOrderLine { productId: string; quantity: string; optionIds: string[]; note: string | null; discountAmount: string; discountPercent: string | null }

const orderCols = {
  id: openOrders.id, locationId: openOrders.locationId, tableId: openOrders.tableId, tableName: openOrders.tableName, name: openOrders.name, status: openOrders.status,
  version: openOrders.version, total: openOrders.total, itemCount: openOrders.itemCount, openedBy: openOrders.openedBy, createdAt: openOrders.createdAt,
  updatedAt: openOrders.updatedAt, closedAt: openOrders.closedAt, cancelReason: openOrders.cancelReason,
};

/** Tables and open bills (Advanced POS). */
export class OpenOrderRepository extends TenantRepository {
  // Tables
  async tables(locationId?: string): Promise<TableRow[]> {
    return this.db
      .select({
        id: diningTables.id, locationId: diningTables.locationId, name: diningTables.name, area: diningTables.area, sortOrder: diningTables.sortOrder, active: diningTables.active,
        posX: diningTables.posX, posY: diningTables.posY, width: diningTables.width, height: diningTables.height, shape: diningTables.shape, seats: diningTables.seats,
      })
      .from(diningTables)
      .where(and(eq(diningTables.organizationId, this.organizationId), locationId ? eq(diningTables.locationId, locationId) : undefined))
      .orderBy(asc(diningTables.area), asc(diningTables.sortOrder), asc(sql`length(${diningTables.name})`), asc(diningTables.name));
  }

  async findTable(id: string) {
    const [row] = await this.db.select().from(diningTables).where(and(eq(diningTables.id, id), eq(diningTables.organizationId, this.organizationId))).limit(1);
    return row ?? null;
  }

  async nextSortOrder(locationId: string, area: string) {
    const [row] = await this.db
      .select({ n: sql<number>`coalesce(max(${diningTables.sortOrder}) + 1, 0)::int` })
      .from(diningTables)
      .where(and(eq(diningTables.organizationId, this.organizationId), eq(diningTables.locationId, locationId), eq(diningTables.area, area)));
    return Number(row?.n ?? 0);
  }

  async insertTables(rows: { locationId: string; name: string; area: string; sortOrder: number; active: boolean; shape?: 'square' | 'round'; seats?: number | null }[]) {
    if (!rows.length) return [];
    return this.db.insert(diningTables).values(rows.map((r) => ({ ...r, organizationId: this.organizationId }))).returning({ id: diningTables.id });
  }

  async updateTable(id: string, patch: Partial<{ name: string; area: string; sortOrder: number; active: boolean; posX: number | null; posY: number | null; width: number; height: number; shape: 'square' | 'round'; seats: number | null }>) {
    await this.db.update(diningTables).set({ ...patch, updatedAt: new Date() }).where(and(eq(diningTables.id, id), eq(diningTables.organizationId, this.organizationId)));
  }

  async deleteTable(id: string) {
    await this.db.delete(diningTables).where(and(eq(diningTables.id, id), eq(diningTables.organizationId, this.organizationId)));
  }

  async openOrderOnTable(tableId: string) {
    const [row] = await this.db.select({ id: openOrders.id }).from(openOrders).where(and(eq(openOrders.tableId, tableId), eq(openOrders.status, 'open'))).limit(1);
    return row ?? null;
  }

  // Bills
  /** Open bills of a store with who opened them and what has been paid on them so far. */
  async openOrders(locationId: string) {
    return rowsOf<{
      id: string; table_id: string | null; table_name: string | null; name: string | null; version: number; total: string; item_count: string;
      opened_by_name: string | null; created_at: string; updated_at: string; paid_so_far: string;
    }>(
      await this.db.execute(sql`
        SELECT o.id, o.table_id, o.table_name, o.name, o.version, o.total::text, o.item_count::text, u.name AS opened_by_name,
               o.created_at, o.updated_at,
               coalesce((SELECT sum(s.total) FROM sales s WHERE s.open_order_id = o.id AND s.status = 'completed'), 0)::text AS paid_so_far
        FROM open_orders o LEFT JOIN "user" u ON u.id = o.opened_by
        WHERE o.organization_id = ${this.organizationId} AND o.location_id = ${locationId} AND o.status = 'open'
        ORDER BY o.created_at`),
    );
  }

  async findOrder(id: string, opts: { lock?: boolean } = {}): Promise<OrderRow | null> {
    const q = this.db.select(orderCols).from(openOrders).where(and(eq(openOrders.id, id), eq(openOrders.organizationId, this.organizationId))).limit(1);
    const [row] = opts.lock ? await q.for('update') : await q;
    return (row as OrderRow | undefined) ?? null;
  }

  async lines(orderId: string): Promise<OrderLineRow[]> {
    return this.db
      .select({
        id: openOrderLines.id, sortOrder: openOrderLines.sortOrder, productId: openOrderLines.productId, quantity: openOrderLines.quantity, optionIds: openOrderLines.optionIds,
        note: openOrderLines.note, discountAmount: openOrderLines.discountAmount, discountPercent: openOrderLines.discountPercent,
      })
      .from(openOrderLines)
      .where(and(eq(openOrderLines.orderId, orderId), eq(openOrderLines.organizationId, this.organizationId)))
      .orderBy(asc(openOrderLines.sortOrder));
  }

  async insertOrder(row: { locationId: string; tableId: string | null; tableName: string | null; name: string | null; total: string; itemCount: string; openedBy: string }) {
    const [created] = await this.db.insert(openOrders).values({ ...row, organizationId: this.organizationId, updatedBy: row.openedBy }).returning({ id: openOrders.id });
    return created!.id;
  }

  /** The bill's items as given, in this order (line ids change on every save). */
  async replaceLines(orderId: string, lines: NewOrderLine[], userId: string) {
    await this.db.delete(openOrderLines).where(and(eq(openOrderLines.orderId, orderId), eq(openOrderLines.organizationId, this.organizationId)));
    if (lines.length) {
      await this.db.insert(openOrderLines).values(lines.map((l, i) => ({ ...l, organizationId: this.organizationId, orderId, sortOrder: i, addedBy: userId })));
    }
  }

  async updateLine(id: string, patch: { quantity: string; discountAmount: string }) {
    await this.db.update(openOrderLines).set(patch).where(and(eq(openOrderLines.id, id), eq(openOrderLines.organizationId, this.organizationId)));
  }

  async deleteLines(ids: string[]) {
    if (!ids.length) return;
    await this.db.delete(openOrderLines).where(and(inArray(openOrderLines.id, ids), eq(openOrderLines.organizationId, this.organizationId)));
  }

  /** Any change to a bill moves its version on, so a device holding an older copy is refused. */
  async updateOrder(
    id: string,
    userId: string,
    patch: Partial<{ tableId: string | null; tableName: string | null; name: string | null; status: 'open' | 'paid' | 'cancelled' | 'merged'; mergedIntoId: string; total: string; itemCount: string; closedAt: Date; cancelledBy: string; cancelReason: string | null }>,
  ) {
    const [row] = await this.db
      .update(openOrders)
      .set({ ...patch, version: sql`${openOrders.version} + 1`, updatedBy: userId, updatedAt: new Date() })
      .where(and(eq(openOrders.id, id), eq(openOrders.organizationId, this.organizationId)))
      .returning({ version: openOrders.version });
    return row!.version;
  }

  /** Sales that paid (part of) a bill. */
  async salesOf(orderId: string) {
    return this.db
      .select({ id: tables.sales.id, saleNo: tables.sales.saleNo, total: tables.sales.total, status: tables.sales.status, completedAt: tables.sales.completedAt })
      .from(tables.sales)
      .where(and(eq(tables.sales.openOrderId, orderId), eq(tables.sales.organizationId, this.organizationId)))
      .orderBy(asc(tables.sales.completedAt));
  }

  /** Cancelled bills, newest first, with who cancelled them (managers' check on items given away). */
  async cancelled(f: { from?: Date; to?: Date; limit: number; offset: number }) {
    const where = and(
      eq(openOrders.organizationId, this.organizationId),
      eq(openOrders.status, 'cancelled'),
      f.from ? gte(openOrders.closedAt, f.from) : undefined,
      f.to ? lt(openOrders.closedAt, f.to) : undefined,
    );
    const rows = await this.db
      .select({
        ...orderCols,
        cancelledByName: sql<string | null>`(SELECT name FROM "user" WHERE id = ${openOrders.cancelledBy})`,
        locationName: sql<string>`(SELECT name FROM locations WHERE id = ${openOrders.locationId})`,
        total_count: sql<number>`count(*) OVER()::int`,
      })
      .from(openOrders)
      .where(where)
      .orderBy(desc(openOrders.closedAt))
      .limit(f.limit)
      .offset(f.offset);
    return { rows, total: rows.length ? Number(rows[0]!.total_count) : 0 };
  }

  /** Item lines of several bills (product names included), for the cancelled-bills list. */
  async linesWithNames(orderIds: string[]) {
    if (!orderIds.length) return [];
    return this.db
      .select({ orderId: openOrderLines.orderId, productName: tables.products.name, quantity: openOrderLines.quantity, note: openOrderLines.note })
      .from(openOrderLines)
      .innerJoin(tables.products, eq(tables.products.id, openOrderLines.productId))
      .where(and(inArray(openOrderLines.orderId, orderIds), eq(openOrderLines.organizationId, this.organizationId)))
      .orderBy(asc(openOrderLines.orderId), asc(openOrderLines.sortOrder));
  }
}
