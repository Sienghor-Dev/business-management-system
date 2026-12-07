<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ArrowDownLeft, ArrowUpRight, Check, Lock, PlayCircle } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiFormField, UiModal, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiTextInput, UiTextarea, formatDateTime, formatMoney, useConfirm } from '@bms/ui';
import { dec, secondCurrencyFor, sub } from '@bms/shared';
import { api } from '@/app/api';
import { useAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import { pending as offlinePending, syncPending, syncing as offlineSyncing } from '@/modules/sales/offline/queue';

/** One drawer per currency: float, cash in, change out, refunds, pay-ins/outs and the count. */
interface Drawer { currency: string; accountName: string; openingFloat: string; cashIn: string; changeOut: string; refunds: string; payIns: string; payOuts: string; expectedCash: string | null; countedCash: string | null; variance: string | null; rate: string | null; varianceBase: string | null }
interface Session { id: string; sessionNo: string; status: string; openingFloat: string; openedAt: string; closedAt: string | null; expectedCash: string | null; countedCash: string | null; variance: string | null; requiresApproval: boolean; cashierName: string; accountName: string; cashierId: string; currencies: Drawer[]; movements: { id: string; movementType: string; amount: string; currency: string | null; reason: string; createdAt: string }[]; live: { cashSales: string; refunds: string; payIns: string; payOuts: string; expectedCash: string } | null }
const session = useSession();
const confirm = useConfirm();
const accounts = useAccounts();
const cur = computed(() => session.currency);
const second = computed(() => secondCurrencyFor(cur.value));
const current = useApiQuery(['finance', 'cash-session', 'current'], () => api.get<{ data: Session | null }>('/finance/cash-sessions/current').then((r) => r.data), { enabled: () => session.can('cash_sessions.operate'), refetchInterval: 30_000 });
const history = useApiQuery(['finance', 'cash-sessions'], () => api.get<{ data: (Session & { cashierName: string; locationName: string })[] }>('/finance/cash-sessions').then((r) => r.data));
const s = computed(() => current.data.value);
const drawers = computed(() => s.value?.currencies ?? []);

const float = ref('');
const floatSecond = ref('');
const open = useApiMutation(
  () => api.post('/finance/cash-sessions', { openingFloat: float.value || '0', ...(second.value && Number(floatSecond.value) ? { floats: [{ currency: second.value, amount: floatSecond.value }] } : {}) }),
  { success: 'Register opened', invalidate: [['finance']] },
);
const moveOpen = ref(false);
const move = reactive({ movementType: 'pay_out' as 'pay_in' | 'pay_out', amount: '', currency: '', reason: '', counterAccountId: null as string | null });
const moveCurrency = computed(() => move.currency || cur.value);
function startMove(type: 'pay_in' | 'pay_out') {
  Object.assign(move, { movementType: type, amount: '', currency: cur.value, reason: '', counterAccountId: null });
  moveOpen.value = true;
}
const doMove = useApiMutation(() => api.post(`/finance/cash-sessions/${s.value!.id}/movements`, { ...move, currency: moveCurrency.value, counterAccountId: move.counterAccountId ?? undefined }), { success: 'Cash movement recorded', invalidate: [['finance']], onSuccess: () => (moveOpen.value = false) });

const closeOpen = ref(false);
const counts = reactive<Record<string, string>>({});
const note = ref('');
function startClose() {
  for (const d of drawers.value) counts[d.currency] = '';
  note.value = '';
  closeOpen.value = true;
}
const varianceOf = (d: Drawer) => (counts[d.currency] !== '' && counts[d.currency] !== undefined && d.expectedCash !== null ? sub(counts[d.currency]!, d.expectedCash) : null);
const allCounted = computed(() => drawers.value.every((d) => counts[d.currency] !== '' || dec(d.expectedCash ?? 0).eq(0)));
const close = useApiMutation(
  () => api.post(`/finance/cash-sessions/${s.value!.id}/close`, {
    countedCash: counts[cur.value] || '0',
    counts: drawers.value.filter((d) => d.currency !== cur.value).map((d) => ({ currency: d.currency, amount: counts[d.currency] || '0' })),
    note: note.value || null,
  }),
  { success: 'Register closed', invalidate: [['finance']], onSuccess: () => (closeOpen.value = false) },
);
const approve = useApiMutation((id: string) => api.post(`/finance/cash-sessions/${id}/approve`, {}), { success: 'Closing approved', invalidate: [['finance']] });
async function onApprove(row: Session) {
  const r = await confirm({ title: `Approve ${row.sessionNo}?`, message: `Variance ${formatMoney(row.variance, cur.value)} will be posted to Cash over / short.`, confirmLabel: 'Approve' });
  if (r.confirmed) approve.mutate(row.id);
}
const net = (d: Drawer) => sub(d.payIns, d.payOuts).toFixed(4);
</script>
<template>
  <div class="page">
    <UiPageHeader title="Cash register" description="Open with a float, sell, record pay-ins and pay-outs, then count each currency in the drawer. Variances need a manager's approval." />
    <UiPermissionGate permission="cash_sessions.operate">
      <UiCard v-if="!s" title="Open the register" class="mb">
        <div class="open-row">
          <UiFormField :label="`Opening float (${cur})`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="float" :currency="cur" /></template></UiFormField>
          <UiFormField v-if="second" :label="`Opening float (${second})`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="floatSecond" :currency="second" /></template></UiFormField>
          <UiButton variant="primary" :icon="PlayCircle" :loading="open.isPending.value" @click="open.mutate(undefined)">Open register</UiButton>
        </div>
      </UiCard>
      <UiCard v-else :title="`${s.sessionNo} · open`" :description="`Opened ${formatDateTime(s.openedAt, session.timezone)}`" class="mb">
        <template #actions>
          <UiButton size="sm" :icon="ArrowDownLeft" @click="startMove('pay_in')">Pay in</UiButton>
          <UiButton size="sm" :icon="ArrowUpRight" @click="startMove('pay_out')">Pay out</UiButton>
          <UiButton size="sm" variant="primary" :icon="Lock" @click="startClose">Close & count</UiButton>
        </template>
        <div class="drawers">
          <section v-for="d in drawers" :key="d.currency" class="drawer" :aria-label="`${d.currency} drawer`">
            <header><strong>{{ d.currency }}</strong><span class="muted">{{ d.accountName }}</span></header>
            <dl>
              <div><dt>Float</dt><dd>{{ formatMoney(d.openingFloat, d.currency) }}</dd></div>
              <div><dt>Cash taken</dt><dd class="num-pos">+{{ formatMoney(d.cashIn, d.currency) }}</dd></div>
              <div v-if="Number(d.changeOut)"><dt>Change given</dt><dd class="num-neg">−{{ formatMoney(d.changeOut, d.currency) }}</dd></div>
              <div v-if="Number(d.refunds)"><dt>Cash refunds</dt><dd class="num-neg">−{{ formatMoney(d.refunds, d.currency) }}</dd></div>
              <div v-if="Number(d.payIns) || Number(d.payOuts)"><dt>Pay-ins / outs</dt><dd>{{ formatMoney(net(d), d.currency, { sign: true }) }}</dd></div>
              <div class="expected"><dt>Expected in drawer</dt><dd>{{ formatMoney(d.expectedCash, d.currency) }}</dd></div>
            </dl>
          </section>
        </div>
      </UiCard>
    </UiPermissionGate>
    <UiCard title="Register history" :description="second ? `Amounts in ${cur}; other currencies valued at the closing rate.` : undefined" flush>
      <UiDataTable :columns="[{ key: 'sessionNo', label: 'Session' }, { key: 'cashierName', label: 'Cashier' }, { key: 'expectedCash', label: 'Expected', align: 'right', hideBelow: 'sm' }, { key: 'countedCash', label: 'Counted', align: 'right', hideBelow: 'sm' }, { key: 'variance', label: 'Variance', align: 'right' }, { key: 'status', label: 'Status' }, { key: 'act', label: '' }]" :rows="history.data.value" :loading="history.isLoading.value" dense empty-title="No register sessions yet">
        <template #cell-sessionNo="{ row }"><span class="mono cell-title">{{ row.sessionNo }}</span><div class="cell-sub">{{ formatDateTime(row.openedAt, session.timezone) }}</div></template>
        <template #cell-expectedCash="{ row }">{{ row.expectedCash ? formatMoney(row.expectedCash, cur) : '—' }}</template>
        <template #cell-countedCash="{ row }">{{ row.countedCash ? formatMoney(row.countedCash, cur) : '—' }}</template>
        <template #cell-variance="{ row }"><span v-if="row.variance" :class="Number(row.variance) < 0 ? 'num-neg' : Number(row.variance) > 0 ? 'num-pos' : 'subtle'">{{ formatMoney(row.variance, cur, { sign: true }) }}</span></template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status === 'closed' ? 'pending' : row.status" :label="row.status === 'closed' ? 'Awaiting approval' : undefined" /></template>
        <template #cell-act="{ row }"><UiPermissionGate permission="cash_sessions.approve"><UiButton v-if="row.status === 'closed'" size="sm" :icon="Check" @click="onApprove(row)">Approve</UiButton></UiPermissionGate></template>
      </UiDataTable>
    </UiCard>
    <UiModal v-model:open="moveOpen" :title="move.movementType === 'pay_in' ? 'Pay cash in' : 'Pay cash out'" size="sm">
      <div class="ui-stack">
        <UiFormField v-if="drawers.length > 1" label="Drawer"><template #default="{ id }"><UiSelect :id="id" v-model="move.currency" :options="drawers.map((d) => ({ value: d.currency, label: d.currency }))" /></template></UiFormField>
        <UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="move.amount" :currency="moveCurrency" /></template></UiFormField>
        <UiFormField label="Reason" required><template #default="{ id }"><UiTextInput :id="id" v-model="move.reason" placeholder="Ice delivery" /></template></UiFormField>
        <UiFormField label="Account" hint="Default: Miscellaneous expenses"><template #default="{ id }"><UiSelect :id="id" v-model="move.counterAccountId" :options="accounts.options()" placeholder="Default" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="moveOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!move.amount || !move.reason" :loading="doMove.isPending.value" @click="doMove.mutate(undefined)">Record</UiButton></template>
    </UiModal>
    <UiModal v-model:open="closeOpen" title="Count the drawer" description="Count each currency separately." size="sm">
      <div class="ui-stack">
        <div v-for="d in drawers" :key="d.currency" class="count">
          <UiFormField :label="`${d.currency} counted`" :hint="`Expected ${formatMoney(d.expectedCash, d.currency)}`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="counts[d.currency]" :currency="d.currency" :autofocus="d.currency === cur" /></template></UiFormField>
          <p v-if="varianceOf(d)" class="count__var" :class="varianceOf(d)!.eq(0) ? 'ok' : 'off'">{{ varianceOf(d)!.eq(0) ? 'Balances' : `${varianceOf(d)!.gt(0) ? 'Over' : 'Short'} by ${formatMoney(varianceOf(d)!.abs().toFixed(4), d.currency)}` }}</p>
        </div>
        <UiAlert v-if="offlinePending.length" tone="danger" title="Offline sales are still on this device">
          {{ offlinePending.length }} sale{{ offlinePending.length === 1 ? '' : 's' }} made offline {{ offlinePending.length === 1 ? 'has' : 'have' }} not reached the server, so the expected cash is not complete yet.
          <button type="button" class="ui-link-button" :disabled="offlineSyncing" @click="syncPending()">{{ offlineSyncing ? 'Sending…' : 'Send them now' }}</button>
        </UiAlert>
        <UiAlert v-if="drawers.some((d) => varianceOf(d) && !varianceOf(d)!.eq(0))" tone="warning">A manager reviews variances above the threshold.</UiAlert>
        <UiFormField label="Note"><template #default="{ id }"><UiTextarea :id="id" v-model="note" :rows="2" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="closeOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!allCounted || offlinePending.length > 0" :loading="close.isPending.value" @click="close.mutate(undefined)">Close register</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.open-row { display: flex; align-items: flex-end; gap: var(--space-3); flex-wrap: wrap; max-width: 720px; }
.open-row > :not(button) { flex: 1 1 200px; }
.drawers { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 280px), 1fr)); gap: var(--space-3); }
.drawer { padding: var(--space-3) var(--space-4); border-radius: var(--radius-md); background: var(--surface-sunken); min-width: 0; }
.drawer header { display: flex; align-items: baseline; justify-content: space-between; gap: var(--space-2); margin-bottom: var(--space-2); }
.drawer header strong { font-size: var(--text-md); }
.drawer header .muted { font-size: var(--text-sm); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.drawer dl { margin: 0; display: flex; flex-direction: column; gap: 4px; }
.drawer dl div { display: flex; justify-content: space-between; gap: var(--space-3); }
.drawer dt { color: var(--text-muted); font-size: var(--text-sm); }
.drawer dd { margin: 0; font-variant-numeric: tabular-nums; }
.drawer .expected { margin-top: 4px; padding-top: 6px; border-top: 1px dashed var(--border-strong); font-weight: var(--weight-semibold); }
.drawer .expected dt { color: var(--text); }
.count__var { margin: 4px 0 0; font-size: var(--text-sm); }
.count__var.ok { color: var(--success-text); }
.count__var.off { color: var(--warning-text); }
</style>
