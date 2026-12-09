import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

const { kitchenStations, kitchenTickets, openOrders, products, options } = tables;
export type KitchenTicketItem = tables.KitchenTicketItem;

export interface StationRow { id: string; name: string; categoryIds: string[]; sortOrder: number; display: boolean }
export interface NewTicket { locationId: string; stationId: string; stationName: string; openOrderId: string | null; saleId: string | null; label: string; kind: 'order' | 'void'; items: KitchenTicketItem[]; createdBy: string }

const ticketCols = {
  id: kitchenTickets.id, seq: kitchenTickets.seq, locationId: kitchenTickets.locationId, stationId: kitchenTickets.stationId, stationName: kitchenTickets.stationName, openOrderId: kitchenTickets.openOrderId,
  saleId: kitchenTickets.saleId, label: kitchenTickets.label, kind: kitchenTickets.kind, items: kitchenTickets.items, status: kitchenTickets.status, printedAt: kitchenTickets.printedAt,
  bumpedAt: kitchenTickets.bumpedAt, createdAt: kitchenTickets.createdAt,
};

/** Kitchen stations and their tickets (Advanced POS: printers and cash drawer). */
export class KitchenRepository extends TenantRepository {
  async stations(): Promise<StationRow[]> {
    return this.db
      .select({ id: kitchenStations.id, name: kitchenStations.name, categoryIds: kitchenStations.categoryIds, sortOrder: kitchenStations.sortOrder, display: kitchenStations.display })
      .from(kitchenStations)
      .where(eq(kitchenStations.organizationId, this.organizationId))
      .orderBy(asc(kitchenStations.sortOrder), asc(kitchenStations.name));
  }

  async findStation(id: string) {
    const [row] = await this.db.select().from(kitchenStations).where(and(eq(kitchenStations.id, id), eq(kitchenStations.organizationId, this.organizationId))).limit(1);
    return row ?? null;
  }

  async insertStation(v: { name: string; categoryIds: string[]; sortOrder: number; display: boolean }) {
    const [row] = await this.db.insert(kitchenStations).values({ ...v, organizationId: this.organizationId }).returning({ id: kitchenStations.id });
    return row!.id;
  }

  async updateStation(id: string, v: Partial<{ name: string; categoryIds: string[]; sortOrder: number; display: boolean }>) {
    await this.db.update(kitchenStations).set({ ...v, updatedAt: new Date() }).where(and(eq(kitchenStations.id, id), eq(kitchenStations.organizationId, this.organizationId)));
  }

  async deleteStation(id: string) {
    await this.db.delete(kitchenStations).where(and(eq(kitchenStations.id, id), eq(kitchenStations.organizationId, this.organizationId)));
  }

  async nextStationOrder() {
    const [row] = await this.db.select({ n: sql<number>`coalesce(max(${kitchenStations.sortOrder}) + 1, 0)::int` }).from(kitchenStations).where(eq(kitchenStations.organizationId, this.organizationId));
    return Number(row?.n ?? 0);
  }

  /** Names and categories of products, and names of options, for tickets (inactive ones included). */
  async ticketNames(productIds: string[], optionIds: string[]) {
    const [prods, opts] = await Promise.all([
      productIds.length
        ? this.db.select({ id: products.id, name: products.name, categoryId: products.categoryId }).from(products).where(and(eq(products.organizationId, this.organizationId), inArray(products.id, productIds)))
        : [],
      optionIds.length ? this.db.select({ id: options.id, name: options.name }).from(options).where(and(eq(options.organizationId, this.organizationId), inArray(options.id, optionIds))) : [],
    ]);
    return { products: new Map(prods.map((p) => [p.id, p])), options: new Map(opts.map((o) => [o.id, o.name])) };
  }

  async kitchenSent(orderId: string) {
    const [row] = await this.db.select({ sent: openOrders.kitchenSent }).from(openOrders).where(and(eq(openOrders.id, orderId), eq(openOrders.organizationId, this.organizationId))).limit(1);
    return row?.sent ?? {};
  }

  /** What the kitchen has of a bill. Not a change to the bill: its version stays. */
  async setKitchenSent(orderId: string, sent: Record<string, string>) {
    await this.db.update(openOrders).set({ kitchenSent: sent }).where(and(eq(openOrders.id, orderId), eq(openOrders.organizationId, this.organizationId)));
  }

  async insertTickets(rows: NewTicket[]) {
    if (!rows.length) return;
    await this.db.insert(kitchenTickets).values(rows.map((r) => ({ ...r, organizationId: this.organizationId })));
  }

  /**
   * Waiting tickets of these stations, marked printed in the same statement: two devices printing for the
   * same station never both get a ticket (rows another device is taking are skipped).
   */
  async claim(locationId: string, stationIds: string[], userId: string) {
    const waiting = this.db
      .select({ id: kitchenTickets.id })
      .from(kitchenTickets)
      .where(and(eq(kitchenTickets.organizationId, this.organizationId), eq(kitchenTickets.locationId, locationId), eq(kitchenTickets.status, 'pending'), inArray(kitchenTickets.stationId, stationIds)))
      .orderBy(asc(kitchenTickets.seq))
      .limit(20)
      .for('update', { skipLocked: true });
    const rows = await this.db
      .update(kitchenTickets)
      .set({ status: 'printed', printedAt: new Date(), printedBy: userId })
      .where(inArray(kitchenTickets.id, waiting))
      .returning(ticketCols);
    return rows.sort((a, b) => a.seq - b.seq);
  }

  /** Tickets of one business day (in the business's time zone), newest first. */
  async tickets(q: { locationId: string; date: string; timezone: string; stationId?: string }) {
    return this.db
      .select(ticketCols)
      .from(kitchenTickets)
      .where(
        and(
          eq(kitchenTickets.organizationId, this.organizationId),
          eq(kitchenTickets.locationId, q.locationId),
          sql`(${kitchenTickets.createdAt} at time zone ${q.timezone})::date = ${q.date}::date`,
          q.stationId ? eq(kitchenTickets.stationId, q.stationId) : undefined,
        ),
      )
      .orderBy(desc(kitchenTickets.seq))
      .limit(300);
  }

  async findTicket(id: string) {
    const [row] = await this.db.select(ticketCols).from(kitchenTickets).where(and(eq(kitchenTickets.id, id), eq(kitchenTickets.organizationId, this.organizationId))).limit(1);
    return row ?? null;
  }

  /**
   * A kitchen screen: the tickets of its stations still to make (oldest first), and those done in the last
   * half hour (newest first), to bring one back by mistake.
   */
  async screen(locationId: string, stationIds: string[]) {
    const mine = and(eq(kitchenTickets.organizationId, this.organizationId), eq(kitchenTickets.locationId, locationId), inArray(kitchenTickets.stationId, stationIds));
    const [open, done] = await Promise.all([
      this.db.select(ticketCols).from(kitchenTickets).where(and(mine, eq(kitchenTickets.status, 'pending'))).orderBy(asc(kitchenTickets.seq)).limit(100),
      this.db.select(ticketCols).from(kitchenTickets).where(and(mine, eq(kitchenTickets.status, 'bumped'), sql`${kitchenTickets.bumpedAt} > now() - interval '30 minutes'`)).orderBy(desc(kitchenTickets.bumpedAt)).limit(20),
    ]);
    return { open, done };
  }

  /** Mark done on the kitchen screen (only a ticket still waiting); false if it was not waiting. */
  async bump(id: string, userId: string) {
    const rows = await this.db
      .update(kitchenTickets)
      .set({ status: 'bumped', bumpedAt: new Date(), bumpedBy: userId })
      .where(and(eq(kitchenTickets.id, id), eq(kitchenTickets.organizationId, this.organizationId), eq(kitchenTickets.status, 'pending')))
      .returning({ id: kitchenTickets.id });
    return rows.length > 0;
  }

  async requeue(id: string) {
    await this.db.update(kitchenTickets).set({ status: 'pending', printedAt: null, printedBy: null, bumpedAt: null, bumpedBy: null }).where(and(eq(kitchenTickets.id, id), eq(kitchenTickets.organizationId, this.organizationId)));
  }
}
