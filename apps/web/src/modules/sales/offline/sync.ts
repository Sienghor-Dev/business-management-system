import { onBeforeUnmount, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { useToast } from '@bms/ui';
import { onReconnect, online } from '@/app/connectivity';
import { useSession } from '@/app/session';
import { loadSnapshot, refreshSnapshot } from './snapshot';
import { pending, refreshPending, syncPending } from './queue';

const REFRESH_MS = 5 * 60_000;

/**
 * Offline selling in the background (Advanced POS): keeps the catalogue snapshot fresh and sends sales
 * made offline as soon as the server answers again. Call once from the app layout.
 */
export function useOfflineSelling() {
  const session = useSession();
  const qc = useQueryClient();
  const toast = useToast();
  const enabled = () => session.hasFeature('pos_advanced.offline') && session.can('sales.create');

  async function sync() {
    if (!pending.value.length || !online.value) return;
    const r = await syncPending();
    if (r.sent || r.returns) {
      const parts = [r.sent ? `${r.sent} sale${r.sent === 1 ? '' : 's'}` : '', r.returns ? `${r.returns} void${r.returns === 1 ? '' : 's'} or refund${r.returns === 1 ? '' : 's'}` : ''].filter(Boolean);
      toast.success(r.sent ? 'Offline sales sent' : 'Offline voids and refunds sent', `${parts.join(' and ')} recorded.`);
      qc.invalidateQueries({ queryKey: [session.organizationId, 'sales'] });
      qc.invalidateQueries({ queryKey: [session.organizationId, 'products'] });
      qc.invalidateQueries({ queryKey: [session.organizationId, 'dashboard'] });
    }
    for (const x of r.refused) toast.error(`${x.ref} needs a manager`, x.reason);
  }

  async function refresh() {
    if (!session.organizationId || !online.value) return;
    if (enabled()) await refreshSnapshot(session.organizationId);
    await sync();
  }

  watch(
    () => [session.organizationId, session.user?.id, enabled()] as const,
    async ([orgId, userId, on]) => {
      if (!orgId || !userId) return;
      // The app's own files are kept on the device only where offline selling is used.
      if (on && import.meta.env.PROD && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
      await refreshPending({ orgId, userId });
      if (on) await loadSnapshot(orgId);
      await refresh();
    },
    { immediate: true },
  );

  const stopReconnect = onReconnect(async () => {
    // The session may have come from the device's saved copy: check it with the server first.
    if (session.offlineSession) {
      await session.loadUser();
      if (session.organizationId) await session.loadContext().catch(() => undefined);
    }
    await refresh();
  });
  const timer = setInterval(() => void refresh(), REFRESH_MS);
  onBeforeUnmount(() => {
    stopReconnect();
    clearInterval(timer);
  });
}
