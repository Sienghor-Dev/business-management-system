import { ref } from 'vue';
import { ApiError, api, errorMessage, isDefinitiveRejection } from '@/app/api';
import { online } from '@/app/connectivity';
import { kvGet, kvSet, queueAll, queueDelete, queuePut } from '@/app/offline-db';

/** What the receipt of an offline sale shows (the server's receipt is not available until it syncs). */
export interface OfflineReceipt {
  ref: string; soldAt: string; cashierName: string; customerName: string | null; currency: string;
  lines: { name: string; quantity: string; unitPrice: string; lineTotal: string; discount: string; promotionName: string | null; options?: string | null; note?: string | null }[];
  subtotal: string; discountTotal: string; taxTotal: string; total: string; totalInSecond: string | null; secondCurrency: string | null;
  payments: { method: string; amount: string; currency: string }[];
  change: { amount: string; currency: string }[];
  /** Voided on this device before it was sent. */
  voided?: { reason: string; at: string };
}

/**
 * A sale made offline, kept on the device until the server has it — or (`kind`) a void or refund of a sale
 * already on the server, done offline and sent to `path`.
 */
export interface QueuedSale {
  key: string;
  kind?: 'sale' | 'void' | 'refund';
  /** Where a void or refund is sent (a sale goes to /sales). */
  path?: string;
  orgId: string;
  cashierId: string;
  ref: string;
  soldAt: string;
  total: string;
  currency: string;
  /** The POST /sales body, including `offline` (or the void / refund body). */
  body: Record<string, unknown>;
  /** A sale's receipt (not on a void or refund). */
  receipt?: OfflineReceipt;
  /** Why the last attempt did not go through (kept for the cashier to see), if it failed. */
  lastError?: string;
  /** The server will not take it until the plan is renewed (FEATURE_LOCKED). */
  locked?: boolean;
}

/** Sales waiting on this device, for the signed-in cashier in this business. */
export const pending = ref<QueuedSale[]>([]);
/** All waiting sales on this device, any cashier or business (sign-out warning). */
export const pendingOnDevice = ref(0);
export const syncing = ref(false);
let scope: { orgId: string; userId: string } | null = null;

export async function refreshPending(s = scope) {
  if (s && (s.orgId !== scope?.orgId || s.userId !== scope?.userId)) {
    scope = s;
    await loadRecent(s);
  }
  scope = s;
  const all = await queueAll<QueuedSale>().catch(() => [] as QueuedSale[]);
  pendingOnDevice.value = all.length;
  pending.value = s ? all.filter((q) => q.orgId === s.orgId && q.cashierId === s.userId).sort((a, b) => a.soldAt.localeCompare(b.soldAt)) : [];
}

export async function enqueue(sale: QueuedSale) {
  await queuePut(sale);
  await refreshPending();
}

/** Sales only (not voids or refunds), and not those voided on the device: what still takes stock. */
export const isLiveSale = (q: QueuedSale) => (q.kind ?? 'sale') === 'sale' && !q.receipt?.voided;
/** "2 offline sales", or "3 offline records" once voids or refunds wait too. */
export const pendingLabel = (items: QueuedSale[]) => {
  const sales = items.every((q) => (q.kind ?? 'sale') === 'sale');
  return `${items.length} offline ${sales ? 'sale' : 'record'}${items.length === 1 ? '' : 's'}`;
};

/** Void a sale that is still waiting on this device: it is sent as a sale voided at this moment. */
export async function voidQueued(queued: QueuedSale, reason: string) {
  // A plain copy: the device's database cannot store the reactive one the list shows.
  const sale = JSON.parse(JSON.stringify(queued)) as QueuedSale;
  const voided = { reason, at: new Date().toISOString() };
  const offline = { ...(sale.body.offline as Record<string, unknown>), voided };
  await queuePut({ ...sale, body: { ...sale.body, offline }, receipt: sale.receipt ? { ...sale.receipt, voided } : sale.receipt });
  await refreshPending();
}

/**
 * Sales this till completed online recently (today), kept on the device so they can be voided or refunded
 * while the connection is down.
 */
export interface RecentSale {
  id: string; saleNo: string; completedAt: string; businessDate: string; total: string; currency: string; customerName: string | null;
  lines: { id: string; name: string; quantity: string; refunded: string; lineTotal: string }[];
  /** Voided, or the refunds done, on this device while offline. */
  voidedOffline?: boolean;
}
const recentKey = (s: { orgId: string; userId: string }) => `recent-sales:${s.orgId}:${s.userId}`;
export const recentSales = ref<RecentSale[]>([]);
export async function loadRecent(s = scope) {
  recentSales.value = s ? ((await kvGet<RecentSale[]>(recentKey(s)).catch(() => undefined)) ?? []) : [];
}
export async function rememberSale(sale: RecentSale) {
  if (!scope) return;
  const today = sale.businessDate;
  const list = [sale, ...recentSales.value.filter((r) => r.id !== sale.id && r.businessDate === today)].slice(0, 40);
  recentSales.value = list;
  await kvSet(recentKey(scope), JSON.parse(JSON.stringify(list))).catch(() => undefined);
}

/** Void, while offline, a sale that is already on the server; it is sent when the connection returns. */
export async function voidOffline(recent: RecentSale, reason: string) {
  const sale = JSON.parse(JSON.stringify(recent)) as RecentSale;
  const at = new Date().toISOString();
  await enqueue({
    key: crypto.randomUUID(), kind: 'void', path: `/sales/${sale.id}/void`, orgId: scope!.orgId, cashierId: scope!.userId, ref: `Void of ${sale.saleNo}`,
    soldAt: at, total: sale.total, currency: sale.currency, body: { reason, offline: { at } },
  });
  await rememberSale({ ...sale, voidedOffline: true });
}

/** Refund items, while offline, from a sale that is already on the server; sent when the connection returns. */
export async function refundOffline(recent: RecentSale, input: { reason: string; restock: boolean; method: string; lines: { saleLineId: string; quantity: string }[]; amount: string }) {
  const sale = JSON.parse(JSON.stringify(recent)) as RecentSale;
  const at = new Date().toISOString();
  const { amount, ...rest } = JSON.parse(JSON.stringify(input)) as typeof input;
  await enqueue({
    key: crypto.randomUUID(), kind: 'refund', path: `/sales/${sale.id}/refunds`, orgId: scope!.orgId, cashierId: scope!.userId, ref: `Refund on ${sale.saleNo}`,
    soldAt: at, total: amount, currency: sale.currency, body: { ...rest, offline: { at } },
  });
  const done = new Map(input.lines.map((l) => [l.saleLineId, Number(l.quantity)]));
  await rememberSale({ ...sale, lines: sale.lines.map((l) => ({ ...l, refunded: String(Number(l.refunded) + (done.get(l.id) ?? 0)) })) });
}

/** OFF-<device>-<n>: unique per device, so receipts can be matched to the synced sale. */
export function nextOfflineRef() {
  let device = localStorage.getItem('bms.deviceId');
  if (!device) {
    device = Array.from(crypto.getRandomValues(new Uint8Array(4)), (b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('');
    localStorage.setItem('bms.deviceId', device);
  }
  const n = Number(localStorage.getItem('bms.offlineSeq') ?? '0') + 1;
  localStorage.setItem('bms.offlineSeq', String(n));
  return `OFF-${device}-${n}`;
}

export interface SyncResult { sent: number; returns: number; refused: { ref: string; reason: string }[]; failed: number }

/**
 * Send waiting sales one at a time, oldest first. Each has its own Idempotency-Key, so a sale whose answer
 * was lost is never recorded twice. A sale the server kept as an issue (OFFLINE_SALE_REFUSED) leaves the
 * device — a manager sees it in Offline review. Other refusals keep it here with the reason.
 */
export async function syncPending(): Promise<SyncResult> {
  const result: SyncResult = { sent: 0, returns: 0, refused: [], failed: 0 };
  if (syncing.value || !scope) return result;
  syncing.value = true;
  const run = async () => {
    await refreshPending();
    for (const sale of [...pending.value]) {
      if (!online.value) break;
      try {
        await api.post(sale.path ?? '/sales', sale.body, { 'Idempotency-Key': sale.key });
        await queueDelete(sale.key);
        if (sale.kind && sale.kind !== 'sale') result.returns++;
        else result.sent++;
      } catch (e) {
        // A void or refund the server will not take (e.g. the sale was refunded meanwhile): a manager must
        // sort out the money handed back, so the cashier is told and it leaves the device.
        if (sale.kind && sale.kind !== 'sale' && isDefinitiveRejection(e) && !(e instanceof ApiError && e.status === 402)) {
          await queueDelete(sale.key);
          result.refused.push({ ref: sale.ref, reason: errorMessage(e) });
        } else if (e instanceof ApiError && e.code === 'OFFLINE_SALE_REFUSED') {
          await queueDelete(sale.key);
          result.refused.push({ ref: sale.ref, reason: (e.details as { reason?: string })?.reason ?? e.message });
        } else if (isDefinitiveRejection(e)) {
          result.failed++;
          await queuePut({ ...sale, lastError: (e as Error).message, locked: e instanceof ApiError && e.status === 402 });
        } else {
          // Network trouble: stop and try again later, in order.
          break;
        }
      }
    }
  };
  try {
    // Two tabs must not send the same queue at once (the key makes it safe; this makes it tidy).
    if (navigator.locks) await navigator.locks.request('bms-offline-sync', run);
    else await run();
  } finally {
    syncing.value = false;
    await refreshPending();
  }
  return result;
}
