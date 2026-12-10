import type { z } from 'zod';
import type { DbExecutor } from '@bms/database';
import type { kitchenStationSchema } from '@bms/contracts';
import { NotFoundError, dec, toBusinessDate, toQuantity } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { hasFeature, type ServiceScope } from '../../../shared/context';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { KitchenRepository, type KitchenTicketItem, type NewTicket, type StationRow } from '../infrastructure/kitchen-repository';
import { itemKey, kitchenDelta, outstanding, type KitchenItem } from '../domain/kitchen';

type StationInput = z.infer<typeof kitchenStationSchema>;

/** The kitchen side of a bill or sale: what to print, where. */
export interface KitchenSource { locationId: string; openOrderId: string | null; saleId: string | null; label: string }

/**
 * Printers and cash drawer (Advanced POS). Kitchen and bar stations print the items of their categories as
 * tickets; tickets wait on the server until a device with the station's printer collects them. The drawer is
 * opened by the device; opening it without a sale is logged here.
 */
export class HardwareService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new KitchenRepository(db, this.t.organizationId);
  }
  private get on() {
    return hasFeature(this.t, 'pos_advanced.hardware');
  }

  // Stations
  stations() {
    return this.repo().stations();
  }

  async createStation(input: StationInput) {
    return this.scope.db.transaction(async (tx) => {
      const id = await this.repo(tx).insertStation({ name: input.name, categoryIds: [...new Set(input.categoryIds)], sortOrder: input.sortOrder ?? (await this.repo(tx).nextStationOrder()), display: input.display ?? false });
      await audit(tx, this.scope, { action: 'kitchen_station.created', entityType: 'kitchen_station', entityId: id, summary: `Station "${input.name}" added` });
      return (await this.repo(tx).findStation(id))!;
    });
  }

  async updateStation(id: string, input: StationInput) {
    return this.scope.db.transaction(async (tx) => {
      const station = await this.repo(tx).findStation(id);
      if (!station) throw new NotFoundError('Station');
      await this.repo(tx).updateStation(id, { name: input.name, categoryIds: [...new Set(input.categoryIds)], display: input.display ?? false, ...(input.sortOrder !== undefined ? { sortOrder: input.sortOrder } : {}) });
      await audit(tx, this.scope, { action: 'kitchen_station.updated', entityType: 'kitchen_station', entityId: id, summary: `Station "${station.name}" changed${station.name !== input.name ? ` to "${input.name}"` : ''}` });
      return (await this.repo(tx).findStation(id))!;
    });
  }

  /** Its tickets keep the station's name. */
  async removeStation(id: string) {
    await this.scope.db.transaction(async (tx) => {
      const station = await this.repo(tx).findStation(id);
      if (!station) throw new NotFoundError('Station');
      await this.repo(tx).deleteStation(id);
      await audit(tx, this.scope, { action: 'kitchen_station.deleted', entityType: 'kitchen_station', entityId: id, summary: `Station "${station.name}" deleted` });
    });
    return { id };
  }

  // Sending
  /**
   * Bring the kitchen up to date with a bill (call inside the transaction that has the bill locked): items not
   * yet sent print on their stations; items sent and since taken off print as a void ticket. `paid` items
   * (being paid now) are then no longer outstanding; `cancel` voids everything outstanding.
   */
  async syncBill(tx: DbExecutor, source: KitchenSource & { openOrderId: string }, current: KitchenItem[], opts: { paid?: KitchenItem[]; cancel?: boolean } = {}) {
    if (!this.on) return { items: '0', tickets: 0 };
    const stations = await this.repo(tx).stations();
    if (!stations.length) return { items: '0', tickets: 0 };
    const sent = await this.repo(tx).kitchenSent(source.openOrderId);
    const target = opts.cancel ? [] : current;
    const { added, removed } = kitchenDelta(target, sent);
    const tickets = [...(await this.buildTickets(tx, stations, source, 'order', added)), ...(await this.buildTickets(tx, stations, source, 'void', removed))];
    await this.repo(tx).insertTickets(tickets);
    await this.repo(tx).setKitchenSent(source.openOrderId, outstanding(target, opts.paid));
    return { items: toQuantity(added.reduce((s, i) => s.plus(i.quantity), dec(0))), tickets: tickets.length };
  }

  /** A counter sale (no bill): its items print on their stations. */
  async sendSale(tx: DbExecutor, source: KitchenSource, items: KitchenItem[]) {
    if (!this.on || !items.length) return;
    const stations = await this.repo(tx).stations();
    if (!stations.length) return;
    await this.repo(tx).insertTickets(await this.buildTickets(tx, stations, source, 'order', items));
  }

  /** How many items of a bill have not gone to the kitchen ('0' when nothing prints). */
  async unsent(orderId: string, current: KitchenItem[]) {
    if (!this.on || !(await this.repo().stations()).length) return '0';
    const { added } = kitchenDelta(current, await this.repo().kitchenSent(orderId));
    return toQuantity(added.reduce((s, i) => s.plus(i.quantity), dec(0)));
  }

  private async buildTickets(tx: DbExecutor, stations: StationRow[], source: KitchenSource, kind: 'order' | 'void', items: KitchenItem[]): Promise<NewTicket[]> {
    if (!items.length) return [];
    const names = await this.repo(tx).ticketNames([...new Set(items.map((i) => i.productId))], [...new Set(items.flatMap((i) => i.optionIds))]);
    const out: NewTicket[] = [];
    for (const st of stations) {
      const mine = items.filter((i) => {
        const cat = names.products.get(i.productId)?.categoryId;
        return !!cat && st.categoryIds.includes(cat);
      });
      if (!mine.length) continue;
      out.push({
        ...source, stationId: st.id, stationName: st.name, kind, createdBy: this.t.userId,
        items: mine.map((i): KitchenTicketItem => ({
          key: itemKey(i), productId: i.productId, name: names.products.get(i.productId)?.name ?? 'Item',
          options: i.optionIds.map((o) => names.options.get(o)).filter((n): n is string => !!n), note: i.note, quantity: toQuantity(i.quantity),
        })),
      });
    }
    return out;
  }

  // Printing
  /** The device prints for these stations: the tickets waiting for them, now marked printed. */
  async claim(input: { stationIds: string[]; locationId?: string }) {
    const location = await resolveLocation(this.scope.db, this.t.organizationId, input.locationId);
    // Stations shown on a kitchen screen are not printed (a printer set up for one before it moved gets nothing).
    const printed = new Set((await this.repo().stations()).filter((s) => !s.display).map((s) => s.id));
    const stationIds = input.stationIds.filter((id) => printed.has(id));
    if (!stationIds.length) return [];
    const rows = await this.scope.db.transaction((tx) => this.repo(tx).claim(location.id, stationIds, this.t.userId));
    return rows.map(view);
  }

  async listTickets(q: { date?: string; stationId?: string; locationId?: string }) {
    const location = await resolveLocation(this.scope.db, this.t.organizationId, q.locationId);
    const date = q.date ?? toBusinessDate(new Date(), this.t.organization.timezone);
    const rows = await this.repo().tickets({ locationId: location.id, date, timezone: this.t.organization.timezone, stationId: q.stationId });
    return { locationId: location.id, date, tickets: rows.map(view) };
  }

  // Kitchen screen
  /** What a kitchen screen shows for its stations (those set to show on a screen). */
  async screen(input: { stationIds: string[]; locationId?: string }) {
    const location = await resolveLocation(this.scope.db, this.t.organizationId, input.locationId);
    const shown = (await this.repo().stations()).filter((s) => s.display && input.stationIds.includes(s.id));
    if (!shown.length) return { locationId: location.id, stations: [], open: [], done: [] };
    const { open, done } = await this.repo().screen(location.id, shown.map((s) => s.id));
    return { locationId: location.id, stations: shown.map((s) => ({ id: s.id, name: s.name })), open: open.map(view), done: done.map(view) };
  }

  /** Done: off the screen. Bumping again (two cooks at once, a retry) changes nothing. */
  async bump(id: string) {
    const ticket = await this.repo().findTicket(id);
    if (!ticket) throw new NotFoundError('Ticket');
    await this.repo().bump(id, this.t.userId);
    return view((await this.repo().findTicket(id))!);
  }

  /** Print a ticket again, or bring a bumped one back to the kitchen screen: it waits once more. */
  async reprint(id: string) {
    const ticket = await this.repo().findTicket(id);
    if (!ticket) throw new NotFoundError('Ticket');
    await this.repo().requeue(id);
    return view((await this.repo().findTicket(id))!);
  }

  // Cash drawer
  /** Opening the drawer without a sale: the device opens it; this keeps the record. */
  async openDrawer(reason: string) {
    await audit(this.scope.db, this.scope, { action: 'cash_drawer.opened', entityType: 'cash_drawer', summary: `Cash drawer opened without a sale: ${reason}` });
    return { openedAt: new Date().toISOString() };
  }
}

const view = ({ seq: _seq, ...r }: Awaited<ReturnType<KitchenRepository['claim']>>[number]) => ({ ...r, printedAt: r.printedAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString() });
