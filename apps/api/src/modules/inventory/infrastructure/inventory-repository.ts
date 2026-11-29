import { and, eq, inArray, ne, sql } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import type { MovementTypeDb } from '@bms/database/schema';
import { rowsOf } from '../../../shared/sequences';

export interface LockedBalance {
  productId: string;
  locationId: string;
  quantity: string;
  averageCost: string;
  totalValue: string;
}

export class InventoryRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly organizationId: string,
  ) {}

  async findProducts(ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .select({
        id: tables.products.id,
        name: tables.products.name,
        sku: tables.products.sku,
        productType: tables.products.productType,
        trackInventory: tables.products.trackInventory,
        hasVariants: tables.products.hasVariants,
        status: tables.products.status,
        minStock: tables.products.minStock,
      })
      .from(tables.products)
      .where(and(eq(tables.products.organizationId, this.organizationId), inArray(tables.products.id, ids)));
  }

  async findLocations(ids: string[]) {
    if (!ids.length) return [];
    return this.db
      .select()
      .from(tables.locations)
      .where(and(eq(tables.locations.organizationId, this.organizationId), inArray(tables.locations.id, ids)));
  }

  /**
   * Ensure balance rows exist, then lock them in a deterministic order
   * (product, location) so concurrent transactions cannot deadlock or both
   * sell the same units.
   */
  async lockBalances(keys: { productId: string; locationId: string }[]): Promise<Map<string, LockedBalance>> {
    const unique = [...new Map(keys.map((k) => [`${k.productId}:${k.locationId}`, k])).values()].sort((a, b) =>
      a.productId === b.productId ? a.locationId.localeCompare(b.locationId) : a.productId.localeCompare(b.productId),
    );
    if (!unique.length) return new Map();
    await this.db
      .insert(tables.inventoryBalances)
      .values(unique.map((k) => ({ organizationId: this.organizationId, productId: k.productId, locationId: k.locationId })))
      .onConflictDoNothing();
    const pairs = sql.join(
      unique.map((k) => sql`(${k.productId}::uuid, ${k.locationId}::uuid)`),
      sql`, `,
    );
    const rows = rowsOf<{ product_id: string; location_id: string; quantity: string; average_cost: string; total_value: string }>(
      await this.db.execute(sql`
        SELECT product_id, location_id, quantity::text, average_cost::text, total_value::text
        FROM inventory_balances
        WHERE organization_id = ${this.organizationId} AND (product_id, location_id) IN (${pairs})
        ORDER BY product_id, location_id
        FOR UPDATE
      `),
    );
    return new Map(
      rows.map((r) => [
        `${r.product_id}:${r.location_id}`,
        { productId: r.product_id, locationId: r.location_id, quantity: r.quantity, averageCost: r.average_cost, totalValue: r.total_value },
      ]),
    );
  }

  async saveBalance(b: LockedBalance) {
    await this.db
      .update(tables.inventoryBalances)
      .set({ quantity: b.quantity, averageCost: b.averageCost, totalValue: b.totalValue, version: sql`${tables.inventoryBalances.version} + 1` })
      .where(and(eq(tables.inventoryBalances.productId, b.productId), eq(tables.inventoryBalances.locationId, b.locationId)));
  }

  async insertMovements(rows: (typeof tables.inventoryMovements.$inferInsert)[]) {
    if (!rows.length) return [];
    return this.db.insert(tables.inventoryMovements).values(rows).returning({ id: tables.inventoryMovements.id });
  }

  /** The business's inventory costing method (finance settings; free-package businesses use the default). */
  async costingMethod(): Promise<string | null> {
    const [s] = await this.db.select({ m: tables.financeSettings.costingMethod }).from(tables.financeSettings).where(eq(tables.financeSettings.organizationId, this.organizationId));
    return s?.m ?? null;
  }

  /** Locations where a product currently has non-zero stock. */
  async locationsWithStock(productId: string) {
    const rows = await this.db
      .select({ locationId: tables.inventoryBalances.locationId })
      .from(tables.inventoryBalances)
      .where(and(eq(tables.inventoryBalances.organizationId, this.organizationId), eq(tables.inventoryBalances.productId, productId), ne(tables.inventoryBalances.quantity, '0')));
    return rows.map((r) => r.locationId);
  }

  async allowNegativeStock(): Promise<boolean> {
    const [s] = await this.db
      .select({ allow: tables.organizationSettings.allowNegativeStock, notify: tables.organizationSettings.lowStockNotifications })
      .from(tables.organizationSettings)
      .where(eq(tables.organizationSettings.organizationId, this.organizationId));
    return s?.allow ?? false;
  }

  async lowStockNotificationsEnabled(): Promise<boolean> {
    const [s] = await this.db
      .select({ notify: tables.organizationSettings.lowStockNotifications })
      .from(tables.organizationSettings)
      .where(eq(tables.organizationSettings.organizationId, this.organizationId));
    return s?.notify ?? true;
  }

  async notifyLowStock(product: { id: string; name: string; sku: string }, quantity: string, minStock: string) {
    // One unread low-stock alert per product.
    const existing = rowsOf<{ id: string }>(
      await this.db.execute(sql`
        SELECT id FROM notifications
        WHERE organization_id = ${this.organizationId} AND type = 'low_stock' AND read_at IS NULL AND data->>'productId' = ${product.id}
        LIMIT 1`),
    );
    if (existing.length) return;
    await this.db.insert(tables.notifications).values({
      organizationId: this.organizationId,
      type: 'low_stock',
      title: Number(quantity) <= 0 ? `${product.name} is out of stock` : `${product.name} is running low`,
      body: `${product.sku}: ${Number(quantity)} on hand (minimum ${Number(minStock)})`,
      data: { productId: product.id, quantity, minStock },
    });
  }
}

export type { MovementTypeDb };
