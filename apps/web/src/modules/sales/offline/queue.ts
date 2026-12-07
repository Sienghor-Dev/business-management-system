import { ref } from 'vue';
import { ApiError, api, isDefinitiveRejection } from '@/app/api';
import { online } from '@/app/connectivity';
import { queueAll, queueDelete, queuePut } from '@/app/offline-db';

/** What the receipt of an offline sale shows (the server's receipt is not available until it syncs). */
export interface OfflineReceipt {
  ref: string; soldAt: string; cashierName: string; customerName: string | null; currency: string;
  lines: { name: string; quantity: string; unitPrice: string; lineTotal: string; discount: string; promotionName: string | null; options?: string | null; note?: string | null }[];
  subtotal: string; discountTotal: string; taxTotal: string; total: string; totalInSecond: string | null; secondCurrency: string | null;
  payments: { method: string; amount: string; currency: string }[];
  change: { amount: string; currency: string }[];
}

/** A sale made offline, kept on the device until the server has it. */
export interface QueuedSale {
  key: string;
  orgId: string;
  cashierId: string;
  ref: string;
  soldAt: string;
  total: string;
  currency: string;
  /** The POST /sales body, including `offline`. */
  body: Record<string, unknown>;
  receipt: OfflineReceipt;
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
  scope = s;
  const all = await queueAll<QueuedSale>().catch(() => [] as QueuedSale[]);
  pendingOnDevice.value = all.length;
  pending.value = s ? all.filter((q) => q.orgId === s.orgId && q.cashierId === s.userId).sort((a, b) => a.soldAt.localeCompare(b.soldAt)) : [];
}

export async function enqueue(sale: QueuedSale) {
  await queuePut(sale);
  await refreshPending();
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

export interface SyncResult { sent: number; refused: { ref: string; reason: string }[]; failed: number }

/**
 * Send waiting sales one at a time, oldest first. Each has its own Idempotency-Key, so a sale whose answer
 * was lost is never recorded twice. A sale the server kept as an issue (OFFLINE_SALE_REFUSED) leaves the
 * device — a manager sees it in Offline review. Other refusals keep it here with the reason.
 */
export async function syncPending(): Promise<SyncResult> {
  const result: SyncResult = { sent: 0, refused: [], failed: 0 };
  if (syncing.value || !scope) return result;
  syncing.value = true;
  const run = async () => {
    await refreshPending();
    for (const sale of [...pending.value]) {
      if (!online.value) break;
      try {
        await api.post('/sales', sale.body, { 'Idempotency-Key': sale.key });
        await queueDelete(sale.key);
        result.sent++;
      } catch (e) {
        if (e instanceof ApiError && e.code === 'OFFLINE_SALE_REFUSED') {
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
