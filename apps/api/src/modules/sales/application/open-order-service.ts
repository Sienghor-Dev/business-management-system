import type { z } from 'zod';
import type { DbExecutor } from '@bms/database';
import type { diningTableBulkSchema, diningTableLayoutSchema, diningTableSchema, openOrderCreateSchema, openOrderLineInput, openOrderMergeSchema } from '@bms/contracts';
import { BusinessRuleError, NotFoundError, dec, toMoney, toQuantity } from '@bms/shared';
import { FLOOR_COLUMNS, FLOOR_ROWS } from '@bms/contracts';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { ProductRepository } from '../../products/infrastructure/product-repository';
import { OpenOrderRepository, type NewOrderLine, type OrderLineRow } from '../infrastructure/open-order-repository';
import { KitchenRepository } from '../infrastructure/kitchen-repository';
import { assertOpen, billLabel, combineLines, staleBill } from '../domain/open-order';
import { SaleService } from './sale-service';
import { HardwareService } from './hardware-service';

type TableInput = z.infer<typeof diningTableSchema>;
type BulkInput = z.infer<typeof diningTableBulkSchema>;
type CreateInput = z.infer<typeof openOrderCreateSchema>;
type LineInput = z.infer<typeof openOrderLineInput>;
type LayoutInput = z.infer<typeof diningTableLayoutSchema>;
type MergeInput = z.infer<typeof openOrderMergeSchema>;

/** Tables of a store, grouped by area (Advanced POS: tables and open bills). */
export class TableService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new OpenOrderRepository(db, this.scope.tenant.organizationId);
  }

  async list(locationId?: string) {
    const location = await resolveLocation(this.scope.db, this.scope.tenant.organizationId, locationId);
    return { locationId: location.id, tables: await this.repo().tables(location.id) };
  }

  async create(input: TableInput) {
    return this.scope.db.transaction(async (tx) => {
      const location = await resolveLocation(tx, this.scope.tenant.organizationId, input.locationId);
      const area = input.area ?? '';
      const sortOrder = input.sortOrder ?? (await this.repo(tx).nextSortOrder(location.id, area));
      const [row] = await this.repo(tx).insertTables([{ locationId: location.id, name: input.name, area, sortOrder, active: input.active, shape: input.shape, seats: input.seats ?? null }]);
      await audit(tx, this.scope, { action: 'table.created', entityType: 'dining_table', entityId: row!.id, summary: `Table "${input.name}" added${area ? ` in ${area}` : ''}` });
      return (await this.repo(tx).findTable(row!.id))!;
    });
  }

  /** "Add tables 1 to 12 in Inside": names already taken at the store are skipped. */
  async bulk(input: BulkInput) {
    return this.scope.db.transaction(async (tx) => {
      const location = await resolveLocation(tx, this.scope.tenant.organizationId, input.locationId);
      const area = input.area ?? '';
      const taken = new Set((await this.repo(tx).tables(location.id)).map((t) => t.name.toLowerCase()));
      let sortOrder = await this.repo(tx).nextSortOrder(location.id, area);
      const rows = [];
      for (let n = input.from; n <= input.to; n++) {
        const name = `${input.prefix}${n}`;
        if (taken.has(name.toLowerCase())) continue;
        rows.push({ locationId: location.id, name, area, sortOrder: sortOrder++, active: true });
      }
      await this.repo(tx).insertTables(rows);
      if (rows.length) {
        await audit(tx, this.scope, { action: 'table.created', entityType: 'dining_table', entityId: location.id, summary: `${rows.length} tables added${area ? ` in ${area}` : ''} (${rows[0]!.name}–${rows.at(-1)!.name})` });
      }
      return { added: rows.length, skipped: input.to - input.from + 1 - rows.length };
    });
  }

  async update(id: string, input: TableInput) {
    return this.scope.db.transaction(async (tx) => {
      const table = await this.repo(tx).findTable(id);
      if (!table) throw new NotFoundError('Table');
      if (!input.active && table.active && (await this.repo(tx).openOrderOnTable(id))) throw new BusinessRuleError('This table has an open bill. Pay or move it first.');
      // A table moved to another area leaves the floor plan of the old one.
      const area = input.area ?? '';
      await this.repo(tx).updateTable(id, {
        name: input.name, area, ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}), active: input.active,
        ...(input.shape ? { shape: input.shape } : {}), ...(input.seats !== undefined ? { seats: input.seats } : {}),
        ...(area !== table.area ? { posX: null, posY: null } : {}),
      });
      await audit(tx, this.scope, { action: 'table.updated', entityType: 'dining_table', entityId: id, summary: `Table "${table.name}" changed${table.name !== input.name ? ` to "${input.name}"` : ''}` });
      return (await this.repo(tx).findTable(id))!;
    });
  }

  /**
   * Floor plan: where tables sit on their area's grid, their size and shape. Tables of one area may not
   * overlap; tables not listed keep their place.
   */
  async layout(input: LayoutInput) {
    return this.scope.db.transaction(async (tx) => {
      const all = await this.repo(tx).tables();
      const byId = new Map(all.map((t) => [t.id, t]));
      for (const l of input.tables) if (!byId.has(l.id)) throw new NotFoundError('Table');
      const next = new Map(all.map((t) => [t.id, { ...t }]));
      for (const l of input.tables) {
        if ((l.posX === null) !== (l.posY === null)) throw new BusinessRuleError('Give a table both a column and a row, or neither');
        Object.assign(next.get(l.id)!, { posX: l.posX, posY: l.posY, width: l.width, height: l.height, shape: l.shape });
      }
      const placed = [...next.values()].filter((t) => t.posX !== null && t.posY !== null);
      for (const t of placed) {
        if (t.posX! + t.width > FLOOR_COLUMNS || t.posY! + t.height > FLOOR_ROWS) throw new BusinessRuleError(`Table ${t.name} goes past the edge of the floor plan`);
        const clash = placed.find((o) => o.id !== t.id && o.locationId === t.locationId && o.area === t.area && t.posX! < o.posX! + o.width && o.posX! < t.posX! + t.width && t.posY! < o.posY! + o.height && o.posY! < t.posY! + t.height);
        if (clash) throw new BusinessRuleError(`Tables ${t.name} and ${clash.name} overlap`);
      }
      for (const l of input.tables) await this.repo(tx).updateTable(l.id, { posX: l.posX, posY: l.posY, width: l.width, height: l.height, shape: l.shape });
      if (input.tables.length) await audit(tx, this.scope, { action: 'table.layout_changed', entityType: 'dining_table', entityId: input.tables[0]!.id, summary: `Floor plan changed (${input.tables.length} table${input.tables.length === 1 ? '' : 's'})` });
      return { tables: await this.repo(tx).tables() };
    });
  }

  /** Old bills keep the table's name; a table with an open bill cannot go. */
  async remove(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const table = await this.repo(tx).findTable(id);
      if (!table) throw new NotFoundError('Table');
      if (await this.repo(tx).openOrderOnTable(id)) throw new BusinessRuleError('This table has an open bill. Pay or move it first.');
      await this.repo(tx).deleteTable(id);
      await audit(tx, this.scope, { action: 'table.deleted', entityType: 'dining_table', entityId: id, summary: `Table "${table.name}" deleted` });
    });
    return { id };
  }
}

/**
 * Open bills (Advanced POS): items ordered for a table or a named customer, kept on the server so every
 * device of the store sees them, and paid at the end (see SaleService: `openOrder` on a sale). A bill holds
 * no stock and touches no accounts until it is paid.
 */
export class OpenOrderService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new OpenOrderRepository(db, this.t.organizationId);
  }

  async list(locationId?: string) {
    const location = await resolveLocation(this.scope.db, this.t.organizationId, locationId);
    const rows = await this.repo().openOrders(location.id);
    return {
      locationId: location.id,
      orders: rows.map((r) => ({
        id: r.id, tableId: r.table_id, tableName: r.table_name, name: r.name, label: billLabel({ tableName: r.table_name, name: r.name }), version: r.version,
        total: toMoney(r.total), itemCount: toQuantity(r.item_count), paidSoFar: toMoney(r.paid_so_far), openedByName: r.opened_by_name,
        openedAt: new Date(r.created_at).toISOString(), updatedAt: new Date(r.updated_at).toISOString(),
      })),
    };
  }

  /** A bill with its items and the products on it (as the till's product list shows them). */
  async get(id: string) {
    const order = await this.repo().findOrder(id);
    if (!order) throw new NotFoundError('Bill');
    const lines = await this.repo().lines(id);
    const ids = [...new Set(lines.map((l) => l.productId))];
    const products = ids.length ? (await new ProductRepository(this.scope.db, this.t.organizationId).list({ ids, status: 'all', stock: 'all', includeVariantParents: true, order: 'asc', limit: 500, offset: 0 })).rows : [];
    const sales = await this.repo().salesOf(id);
    return {
      id: order.id, locationId: order.locationId, tableId: order.tableId, tableName: order.tableName, name: order.name, label: billLabel(order), status: order.status,
      version: order.version, total: order.total, itemCount: order.itemCount, openedAt: order.createdAt.toISOString(), closedAt: order.closedAt?.toISOString() ?? null,
      cancelReason: order.cancelReason,
      unsentToKitchen: order.status === 'open' ? await new HardwareService(this.scope).unsent(id, lines.map(kitchenItem)) : '0',
      lines: lines.map(lineView),
      products,
      sales: sales.map((s) => ({ ...s, completedAt: s.completedAt.toISOString() })),
      paidSoFar: toMoney(sales.filter((s) => s.status === 'completed').reduce((sum, s) => sum.plus(s.total), dec(0))),
    };
  }

  /** Open a bill on a free table or under a name, with the items rung up so far (if any). */
  async create(input: CreateInput) {
    const priced = await this.check(input.lines);
    const id = await this.scope.db.transaction(async (tx) => {
      const location = await resolveLocation(tx, this.t.organizationId, input.locationId);
      const table = input.tableId ? await this.activeTable(tx, input.tableId, location.id) : null;
      const orderId = await this.repo(tx).insertOrder({
        locationId: location.id, tableId: table?.id ?? null, tableName: table?.name ?? null, name: input.name ?? null,
        total: priced.total, itemCount: priced.itemCount, openedBy: this.t.userId,
      });
      await this.repo(tx).replaceLines(orderId, input.lines.map(toRow), this.t.userId);
      await audit(tx, this.scope, { action: 'open_order.opened', entityType: 'open_order', entityId: orderId, summary: `${billLabel({ tableName: table?.name ?? null, name: input.name ?? null })} opened` });
      return orderId;
    });
    return this.get(id);
  }

  /**
   * Save the bill's items as the device shows them. Refused if the bill changed since the device loaded
   * `version` (another device added to it): the device reloads and tries again. Items taken off are logged.
   */
  async saveLines(id: string, input: { version: number; lines: LineInput[] }) {
    const priced = await this.check(input.lines);
    await this.scope.db.transaction(async (tx) => {
      const order = await this.locked(tx, id, input.version);
      const before = await this.repo(tx).lines(id);
      await this.repo(tx).replaceLines(id, input.lines.map(toRow), this.t.userId);
      await this.repo(tx).updateOrder(id, this.t.userId, { total: priced.total, itemCount: priced.itemCount });
      const removed = await this.removedItems(tx, before, input.lines);
      if (removed) await audit(tx, this.scope, { action: 'open_order.items_removed', entityType: 'open_order', entityId: id, summary: `Removed from ${billLabel(order)}: ${removed}` });
    });
    return this.get(id);
  }

  /** Send the items not yet sent to the kitchen and bar printers (and void ones taken off since). */
  async send(id: string) {
    const sent = await this.scope.db.transaction(async (tx) => {
      const order = await this.repo(tx).findOrder(id, { lock: true });
      if (!order) throw new NotFoundError('Bill');
      assertOpen(order);
      const lines = await this.repo(tx).lines(id);
      return new HardwareService(this.scope).syncBill(tx, { locationId: order.locationId, openOrderId: id, saleId: null, label: billLabel(order) }, lines.map(kitchenItem));
    });
    return { ...(await this.get(id)), sent };
  }

  /** The party moved: to another free table, or off tables under a name. */
  async move(id: string, input: { version: number; tableId: string | null; name?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      const order = await this.locked(tx, id, input.version);
      const table = input.tableId ? await this.activeTable(tx, input.tableId, order.locationId) : null;
      const name = input.name !== undefined ? (input.name ?? null) : order.name;
      if (!table && !name) throw new BusinessRuleError('Choose a table or give the bill a name');
      await this.repo(tx).updateOrder(id, this.t.userId, { tableId: table?.id ?? null, tableName: table?.name ?? null, name });
      await audit(tx, this.scope, { action: 'open_order.moved', entityType: 'open_order', entityId: id, summary: `${billLabel(order)} moved to ${billLabel({ tableName: table?.name ?? null, name })}` });
    });
    return this.get(id);
  }

  /**
   * Two parties become one: every item of this bill moves to the end of `intoId`, which keeps its table or name.
   * What the kitchen already had of either bill stays sent. Both bills must be at the versions the till shows.
   */
  async merge(id: string, input: MergeInput) {
    if (id === input.intoId) throw new BusinessRuleError('Choose another bill to merge into');
    // Price the merged bill first (as saving items does); the versions checked under lock below guarantee
    // neither bill changed since these lines were read.
    const combined = combineLines([...(await this.repo().lines(input.intoId)), ...(await this.repo().lines(id))]);
    const priced = await this.check(combined.map(toLineInput));
    await this.scope.db.transaction(async (tx) => {
      // Lock both in a fixed order so two tills merging the same pair cannot deadlock.
      const [first, second] = [id, input.intoId].sort();
      const locked = new Map<string, Awaited<ReturnType<OpenOrderService['locked']>>>();
      for (const oid of [first!, second!]) locked.set(oid, await this.locked(tx, oid, oid === id ? input.version : input.intoVersion));
      const from = locked.get(id)!;
      const into = locked.get(input.intoId)!;
      if (from.locationId !== into.locationId) throw new BusinessRuleError('Bills of different stores cannot be merged');
      await this.repo(tx).replaceLines(into.id, combined.map(toNewLine), this.t.userId);
      await this.repo(tx).replaceLines(id, [], this.t.userId);
      const kitchen = new KitchenRepository(tx, this.t.organizationId);
      const sent = { ...(await kitchen.kitchenSent(into.id)) };
      for (const [key, q] of Object.entries(await kitchen.kitchenSent(id))) sent[key] = toQuantity(dec(sent[key] ?? 0).plus(q));
      await kitchen.setKitchenSent(into.id, sent);
      await kitchen.setKitchenSent(id, {});
      await this.repo(tx).updateOrder(into.id, this.t.userId, { total: priced.total, itemCount: priced.itemCount });
      await this.repo(tx).updateOrder(id, this.t.userId, { status: 'merged', mergedIntoId: into.id, closedAt: new Date(), total: '0', itemCount: '0' });
      await audit(tx, this.scope, { action: 'open_order.merged', entityType: 'open_order', entityId: id, summary: `${billLabel(from)} merged into ${billLabel(into)}` });
    });
    return this.get(input.intoId);
  }

  /** Close a bill without payment. One with items needs a reason (they were made and not paid for). */
  async cancel(id: string, input: { version: number; reason?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      const order = await this.locked(tx, id, input.version);
      const lines = await this.repo(tx).lines(id);
      if (lines.length && !input.reason) throw new BusinessRuleError('Say why the bill is cancelled: it still has items');
      await this.repo(tx).updateOrder(id, this.t.userId, { status: 'cancelled', closedAt: new Date(), cancelledBy: this.t.userId, cancelReason: input.reason ?? null });
      // Items the kitchen was asked to make stop: a void ticket.
      await new HardwareService(this.scope).syncBill(tx, { locationId: order.locationId, openOrderId: id, saleId: null, label: billLabel(order) }, [], { cancel: true });
      await audit(tx, this.scope, {
        action: 'open_order.cancelled', entityType: 'open_order', entityId: id,
        summary: `${billLabel(order)} cancelled${lines.length ? ` with ${lines.length} item line${lines.length === 1 ? '' : 's'}, ${order.total} ${this.t.organization.baseCurrency}: ${input.reason}` : ''}`,
      });
    });
    return this.get(id);
  }

  /** Cancelled bills with their items (managers). */
  async cancelled(q: { page: number; pageSize: number; from?: string; to?: string }) {
    const day = (d: string, plus = 0) => new Date(new Date(`${d}T00:00:00Z`).getTime() + plus * 86_400_000);
    const { rows, total } = await this.repo().cancelled({ from: q.from ? day(q.from) : undefined, to: q.to ? day(q.to, 1) : undefined, limit: q.pageSize, offset: (q.page - 1) * q.pageSize });
    const items = await this.repo().linesWithNames(rows.map((r) => r.id));
    return {
      rows: rows.map((r) => ({
        id: r.id, label: billLabel(r), locationName: r.locationName, total: r.total, itemCount: r.itemCount, openedAt: r.createdAt.toISOString(), cancelledAt: r.closedAt?.toISOString() ?? null,
        cancelledByName: r.cancelledByName, reason: r.cancelReason, items: items.filter((i) => i.orderId === r.id).map((i) => ({ productName: i.productName, quantity: i.quantity, note: i.note })),
      })),
      total,
    };
  }

  /** The items are checked as a sale would be (products, options, discount permission), and priced for the bill's tile. */
  private async check(lines: LineInput[]) {
    if (!lines.length) return { total: '0', itemCount: '0' };
    const q = await new SaleService(this.scope).quote({ lines, orderDiscount: '0', redeemPoints: 0, tip: '0', note: null, customerName: null });
    return { total: q.total, itemCount: toQuantity(lines.reduce((s, l) => s.plus(l.quantity), dec(0))) };
  }

  private async locked(tx: DbExecutor, id: string, version: number) {
    const order = await this.repo(tx).findOrder(id, { lock: true });
    if (!order) throw new NotFoundError('Bill');
    assertOpen(order);
    if (order.version !== version) throw staleBill();
    return order;
  }

  private async activeTable(tx: DbExecutor, tableId: string, locationId: string) {
    const table = await this.repo(tx).findTable(tableId);
    if (!table || table.locationId !== locationId) throw new NotFoundError('Table');
    if (!table.active) throw new BusinessRuleError(`Table ${table.name} is not in use`);
    return table;
  }

  /** "2 × Iced latte, 1 × Croissant": quantities that went down between two copies of a bill. */
  private async removedItems(tx: DbExecutor, before: OrderLineRow[], after: LineInput[]) {
    const qty = new Map<string, ReturnType<typeof dec>>();
    for (const l of before) qty.set(l.productId, (qty.get(l.productId) ?? dec(0)).plus(l.quantity));
    for (const l of after) qty.set(l.productId, (qty.get(l.productId) ?? dec(0)).minus(l.quantity));
    const gone = [...qty].filter(([, q]) => q.gt(0));
    if (!gone.length) return '';
    const names = new Map((await new ProductRepository(tx, this.t.organizationId).list({ ids: gone.map(([id]) => id), status: 'all', stock: 'all', includeVariantParents: true, order: 'asc', limit: 500, offset: 0 })).rows.map((p) => [p.id, p.name]));
    return gone.map(([id, q]) => `${Number(q.toString())} × ${names.get(id) ?? 'item'}`).join(', ');
  }
}

const toRow = (l: LineInput): NewOrderLine => ({
  productId: l.productId, quantity: toQuantity(l.quantity), optionIds: l.options ?? [], note: l.note ?? null,
  discountAmount: toMoney(l.discountAmount ?? '0'), discountPercent: l.discountPercent ?? null,
});
const toNewLine = (l: OrderLineRow): NewOrderLine => ({ productId: l.productId, quantity: toQuantity(l.quantity), optionIds: l.optionIds, note: l.note, discountAmount: toMoney(l.discountAmount), discountPercent: l.discountPercent });
const toLineInput = (l: OrderLineRow): LineInput => ({
  productId: l.productId, quantity: l.quantity, options: l.optionIds, note: l.note, discountAmount: l.discountAmount,
  ...(l.discountPercent !== null ? { discountPercent: dec(l.discountPercent).toString() } : {}),
});
const kitchenItem = (l: OrderLineRow) => ({ productId: l.productId, optionIds: l.optionIds, note: l.note, quantity: l.quantity });
const lineView = (l: OrderLineRow) => ({
  id: l.id, productId: l.productId, quantity: l.quantity, options: l.optionIds, note: l.note, discountAmount: l.discountAmount,
  discountPercent: l.discountPercent === null ? null : dec(l.discountPercent).toString(),
});
