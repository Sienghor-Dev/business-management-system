import { and, asc, eq, inArray } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

type Org<T> = Omit<T, 'organizationId'>;

/** The opening-balance batch (one per business), its account lines and inventory valuations. */
export class OpeningBalanceRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  async batch() {
    const b = tables.openingBalanceBatches;
    const [row] = await this.db.select().from(b).where(eq(b.organizationId, this.org)).orderBy(asc(b.createdAt)).limit(1);
    return row ?? null;
  }

  async insertBatch(values: Org<typeof tables.openingBalanceBatches.$inferInsert>) {
    const [b] = await this.db.insert(tables.openingBalanceBatches).values({ ...values, organizationId: this.org }).returning();
    return b!;
  }

  async updateBatch(id: string, values: Partial<typeof tables.openingBalanceBatches.$inferInsert>) {
    await this.db.update(tables.openingBalanceBatches).set(values).where(and(eq(tables.openingBalanceBatches.id, id), eq(tables.openingBalanceBatches.organizationId, this.org)));
  }

  /** Replace the draft's lines and inventory valuations. */
  async replaceContents(batchId: string, lines: Org<Omit<typeof tables.openingBalanceLines.$inferInsert, 'batchId'>>[], inventory: { productId: string; locationId: string; unitCost: string }[]) {
    await this.db.delete(tables.openingBalanceLines).where(and(eq(tables.openingBalanceLines.organizationId, this.org), eq(tables.openingBalanceLines.batchId, batchId)));
    await this.db.delete(tables.openingBalanceInventory).where(and(eq(tables.openingBalanceInventory.organizationId, this.org), eq(tables.openingBalanceInventory.batchId, batchId)));
    if (lines.length) await this.db.insert(tables.openingBalanceLines).values(lines.map((l) => ({ ...l, batchId, organizationId: this.org })));
    if (inventory.length) await this.db.insert(tables.openingBalanceInventory).values(inventory.map((i) => ({ ...i, batchId, organizationId: this.org })));
  }

  accountsById(ids: string[]) {
    if (!ids.length) return Promise.resolve([] as (typeof tables.accounts.$inferSelect)[]);
    return this.db.select().from(tables.accounts).where(and(eq(tables.accounts.organizationId, this.org), inArray(tables.accounts.id, ids)));
  }

  /** Lines with their account. */
  lines(batchId: string) {
    return this.db
      .select({ l: tables.openingBalanceLines, a: tables.accounts })
      .from(tables.openingBalanceLines)
      .innerJoin(tables.accounts, eq(tables.accounts.id, tables.openingBalanceLines.accountId))
      .where(and(eq(tables.openingBalanceLines.organizationId, this.org), eq(tables.openingBalanceLines.batchId, batchId)))
      .orderBy(asc(tables.accounts.code));
  }

  /** Inventory valuations with the product and the quantity currently on hand. */
  inventory(batchId: string) {
    const i = tables.openingBalanceInventory;
    return this.db
      .select({ i, name: tables.products.name, sku: tables.products.sku, qty: tables.inventoryBalances.quantity })
      .from(i)
      .innerJoin(tables.products, eq(tables.products.id, i.productId))
      .leftJoin(tables.inventoryBalances, and(eq(tables.inventoryBalances.productId, i.productId), eq(tables.inventoryBalances.locationId, i.locationId)))
      .where(and(eq(i.organizationId, this.org), eq(i.batchId, batchId)));
  }

  async recordBooksStart(booksStartDate: string, openingBalanceEntryId: string | null) {
    await this.db.update(tables.financeSettings).set({ booksStartDate, openingBalanceEntryId }).where(eq(tables.financeSettings.organizationId, this.org));
  }
}
