import { computed, ref, watch, type ComputedRef, type Ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { formatQuantity, useToast } from '@bms/ui';
import { ApiError, api, errorMessage } from '@/app/api';
import { online } from '@/app/connectivity';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { DiningTable, OpenBill, OpenBillLine, OpenBillSummary, Product } from '@/app/types';
import { rebaseLines } from './rebase';

/** An item as the bill stores it (the till's cart line without its product details). */
export interface BillLineBody { productId: string; quantity: string; discountAmount?: string; discountPercent?: string; options?: string[]; note?: string }
/** Where a bill sits: a table, or a name for one without a table. */
export interface BillTarget { tableId: string | null; name: string | null }

const SAVE_DELAY_MS = 500;
const REFRESH_MS = 15_000;

/**
 * Tables and open bills at the till (Advanced POS). The bill being served is shown in the cart and saved to
 * the server shortly after every change, so other devices see it. A save from an older copy is refused by
 * the server; the till then reloads the bill and says so.
 */
export function useOpenBill<L>(opts: {
  cart: Ref<L[]>;
  /** The cart as bill items (same order). */
  body: ComputedRef<BillLineBody[]>;
  /** A cart line for a bill item. */
  toLine: (line: OpenBillLine, product: Product) => L;
  /** The same cart line at another quantity (merging this till's changes onto a newer copy of the bill). */
  withQuantity: (line: L, quantity: string) => L;
}) {
  const session = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const tablesOn = computed(() => session.hasFeature('pos_advanced.tables'));
  const canSell = computed(() => session.can('sales.create'));

  const tables = useApiQuery(['tables'], () => api.get<{ data: { locationId: string; tables: DiningTable[] } }>('/tables').then((r) => r.data.tables), { enabled: () => tablesOn.value && online.value });
  // Bills left open when the add-on ends can still be paid or cancelled, so the list is read without it.
  const bills = useApiQuery(['open-orders'], () => api.get<{ data: { orders: OpenBillSummary[] } }>('/open-orders').then((r) => r.data.orders), { enabled: () => canSell.value && online.value, refetchInterval: REFRESH_MS });
  const billByTable = computed(() => new Map((bills.data.value ?? []).filter((b) => b.tableId).map((b) => [b.tableId!, b])));
  const freeTables = computed(() => (tables.data.value ?? []).filter((t) => t.active && !billByTable.value.has(t.id)));
  const refreshBills = () => qc.invalidateQueries({ queryKey: [session.organizationId, 'open-orders'] });

  /** The bill being served (as last saved), or null for a counter sale. */
  const bill = ref<OpenBill | null>(null);
  const saving = ref(false);
  const saveFailed = ref(false);
  const busy = ref(false);
  let lastSaved = '';
  const dirty = computed(() => !!bill.value && JSON.stringify(opts.body.value) !== lastSaved);

  function show(b: OpenBill) {
    const products = new Map(b.products.map((p) => [p.id, p]));
    bill.value = b;
    opts.cart.value = b.lines.filter((l) => products.has(l.productId)).map((l) => opts.toLine(l, products.get(l.productId)!));
    lastSaved = JSON.stringify(opts.body.value);
    saveFailed.value = false;
  }

  async function load(id: string) {
    busy.value = true;
    try {
      const b = (await api.get<{ data: OpenBill }>(`/open-orders/${id}`)).data;
      if (b.status !== 'open') {
        toast.warning(b.status === 'paid' ? 'This bill has been paid' : b.status === 'merged' ? 'This bill was merged into another one' : 'This bill was cancelled', b.label);
        refreshBills();
        return false;
      }
      show(b);
      return true;
    } catch (e) {
      toast.error('Bill not opened', errorMessage(e));
      return false;
    } finally {
      busy.value = false;
    }
  }

  /** Leave the bill (it stays open) and go back to a counter sale. */
  function exit() {
    bill.value = null;
    opts.cart.value = [];
    lastSaved = '';
    refreshBills();
  }

  /** The server refused because the bill moved on or closed elsewhere: show what it is now. */
  async function onConflict(e: unknown) {
    const reason = e instanceof ApiError ? (e.details as { reason?: string } | undefined)?.reason : undefined;
    if (!(e instanceof ApiError) || e.status !== 409 || !reason) return false;
    const id = bill.value?.id;
    if (reason === 'stale_bill' && id) {
      // Changes made here (offline, or while another device saved) go on top of the bill as it is now.
      const base = lastSaved ? (JSON.parse(lastSaved) as BillLineBody[]) : [];
      const local = opts.body.value.map((l) => ({ ...l }));
      const localCart = [...opts.cart.value];
      if (!(await load(id))) return true;
      const plan = rebaseLines(base, local, opts.body.value);
      const serverCart = [...opts.cart.value];
      opts.cart.value = plan.map((p) => opts.withQuantity(p.from === 'server' ? serverCart[p.index]! : localCart[p.index]!, p.quantity));
      if (dirty.value) {
        toast.info('Bill updated on another device', 'Your changes were added to it. Check the bill.');
        schedule();
      } else {
        toast.warning('Bill updated on another device', 'It has been reloaded.');
      }
    } else {
      toast.warning(errorMessage(e), 'Back to a new sale.');
      exit();
    }
    return true;
  }

  async function save() {
    const b = bill.value;
    if (!b || !dirty.value || saving.value) return;
    const body = opts.body.value;
    const sent = JSON.stringify(body);
    saving.value = true;
    try {
      const next = (await api.put<{ data: OpenBill }>(`/open-orders/${b.id}/lines`, { version: b.version, lines: body })).data;
      if (bill.value?.id !== next.id) return;
      bill.value = next;
      lastSaved = sent;
      saveFailed.value = false;
      refreshBills();
    } catch (e) {
      if (await onConflict(e)) return;
      saveFailed.value = true;
      toast.error('Bill not saved', errorMessage(e));
    } finally {
      saving.value = false;
    }
    // Changes made while this save was on its way.
    if (dirty.value && !saveFailed.value) schedule();
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(() => void save(), SAVE_DELAY_MS);
  }
  watch(opts.body, () => dirty.value && online.value && schedule(), { deep: true });
  // Offline, the bill keeps changing on this till; the changes are saved when the connection returns.
  watch(online, (on) => {
    if (on && dirty.value) {
      saveFailed.value = false;
      schedule();
    }
  });
  /** Save now (before paying, moving, …); false if it could not be saved. */
  async function flush() {
    clearTimeout(timer);
    if (dirty.value) await save();
    return !dirty.value && !saveFailed.value;
  }

  /** A new bill on a free table or under a name, with the items already in the cart (if any). */
  async function open(target: BillTarget, withCart: boolean) {
    busy.value = true;
    try {
      const b = (await api.post<{ data: OpenBill }>('/open-orders', { ...target, lines: withCart ? opts.body.value : [] })).data;
      show(b);
      refreshBills();
      return true;
    } catch (e) {
      toast.error('Bill not opened', errorMessage(e));
      return false;
    } finally {
      busy.value = false;
    }
  }

  async function move(target: BillTarget) {
    const b = bill.value;
    if (!b || !(await flush())) return false;
    try {
      bill.value = (await api.post<{ data: OpenBill }>(`/open-orders/${b.id}/move`, { version: bill.value!.version, ...target })).data;
      refreshBills();
      toast.success(`Moved to ${bill.value.label}`);
      return true;
    } catch (e) {
      if (!(await onConflict(e))) toast.error('Bill not moved', errorMessage(e));
      return false;
    }
  }

  /** Put every item of this bill on another open bill (two parties become one); the other bill is shown. */
  async function merge(into: OpenBillSummary) {
    const b = bill.value;
    if (!b || !(await flush())) return false;
    try {
      const next = (await api.post<{ data: OpenBill }>(`/open-orders/${b.id}/merge`, { version: bill.value!.version, intoId: into.id, intoVersion: into.version })).data;
      show(next);
      refreshBills();
      toast.success(`${b.label} merged into ${next.label}`);
      return true;
    } catch (e) {
      // The other bill changed since the list was read: refresh the list and let the cashier try again.
      if (e instanceof ApiError && e.status === 409 && (e.details as { reason?: string } | undefined)?.reason === 'stale_bill') {
        await refreshBills();
        toast.warning('A bill was just changed on another device', 'The bills have been reloaded. Try merging again.');
        if (bill.value?.id === b.id) await load(b.id);
        return false;
      }
      if (!(await onConflict(e))) toast.error('Bills not merged', errorMessage(e));
      return false;
    }
  }

  async function cancel(reason: string) {
    const b = bill.value;
    if (!b) return false;
    clearTimeout(timer);
    try {
      await api.post(`/open-orders/${b.id}/cancel`, { version: b.version, reason: reason || null });
      toast.success(`${b.label} cancelled`);
      exit();
      return true;
    } catch (e) {
      if (!(await onConflict(e))) toast.error('Bill not cancelled', errorMessage(e));
      return false;
    }
  }

  /**
   * Send what the kitchen and bar have not had yet (Printers, Advanced POS); taken-off items print as a void.
   * `quiet`: say nothing when there was nothing to send (leaving the bill).
   */
  async function send(opts: { quiet?: boolean } = {}) {
    const b = bill.value;
    if (!b || !(await flush())) return false;
    try {
      const r = (await api.post<{ data: OpenBill & { sent: { items: string; tickets: number } } }>(`/open-orders/${b.id}/send`)).data;
      if (bill.value?.id === r.id) bill.value = { ...bill.value, unsentToKitchen: r.unsentToKitchen };
      const n = Number(r.sent.items);
      if (n) toast.success(`Sent to the kitchen: ${formatQuantity(r.sent.items)} item${n === 1 ? '' : 's'}`, b.label);
      else if (r.sent.tickets) toast.success('Kitchen told about items taken off', b.label);
      else if (!opts.quiet) toast.info('Nothing new to send', 'Everything on this bill has gone to the kitchen.');
      return true;
    } catch (e) {
      if (!(await onConflict(e))) toast.error('Not sent to the kitchen', errorMessage(e));
      return false;
    }
  }

  /** After a sale paid (part of) the bill: show what is left, or go back to a new sale. */
  async function afterPayment() {
    const b = bill.value;
    if (!b) return;
    const next = (await api.get<{ data: OpenBill }>(`/open-orders/${b.id}`)).data;
    if (next.status === 'open' && next.lines.length) show(next);
    else exit();
    refreshBills();
  }

  return { tablesOn, tables, bills, billByTable, freeTables, bill, saving, saveFailed, dirty, busy, load, exit, open, move, merge, cancel, flush, send, afterPayment, onConflict, refreshBills };
}
