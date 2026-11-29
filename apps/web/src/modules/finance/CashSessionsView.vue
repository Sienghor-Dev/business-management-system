<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ArrowDownLeft, ArrowUpRight, Check, Lock, PlayCircle } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiFormField, UiModal, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiTextInput, UiTextarea, formatDateTime, formatMoney, useConfirm } from '@bms/ui';
import { sub } from '@bms/shared';
import { api } from '@/app/api';
import { useAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface Session { id: string; sessionNo: string; status: string; openingFloat: string; openedAt: string; closedAt: string | null; expectedCash: string | null; countedCash: string | null; variance: string | null; requiresApproval: boolean; cashierName: string; accountName: string; cashierId: string; movements: { id: string; movementType: string; amount: string; reason: string; createdAt: string }[]; live: { cashSales: string; refunds: string; payIns: string; payOuts: string; expectedCash: string } | null }
const session = useSession();
const confirm = useConfirm();
const accounts = useAccounts();
const cur = computed(() => session.currency);
const current = useApiQuery(['finance', 'cash-session', 'current'], () => api.get<{ data: Session | null }>('/finance/cash-sessions/current').then((r) => r.data), { enabled: () => session.can('cash_sessions.operate'), refetchInterval: 30_000 });
const history = useApiQuery(['finance', 'cash-sessions'], () => api.get<{ data: (Session & { cashierName: string; locationName: string })[] }>('/finance/cash-sessions').then((r) => r.data));
const s = computed(() => current.data.value);

const float = ref('');
const open = useApiMutation(() => api.post('/finance/cash-sessions', { openingFloat: float.value || '0' }), { success: 'Register opened', invalidate: [['finance']] });
const moveOpen = ref(false);
const move = reactive({ movementType: 'pay_out' as 'pay_in' | 'pay_out', amount: '', reason: '', counterAccountId: null as string | null });
const doMove = useApiMutation(() => api.post(`/finance/cash-sessions/${s.value!.id}/movements`, { ...move, counterAccountId: move.counterAccountId ?? undefined }), { success: 'Cash movement recorded', invalidate: [['finance']], onSuccess: () => (moveOpen.value = false) });
const closeOpen = ref(false);
const counted = ref('');
const note = ref('');
const variance = computed(() => (s.value?.live && counted.value !== '' ? sub(counted.value, s.value.live.expectedCash) : null));
const close = useApiMutation(() => api.post(`/finance/cash-sessions/${s.value!.id}/close`, { countedCash: counted.value, note: note.value || null }), { success: 'Register closed', invalidate: [['finance']], onSuccess: () => (closeOpen.value = false) });
const approve = useApiMutation((id: string) => api.post(`/finance/cash-sessions/${id}/approve`, {}), { success: 'Closing approved', invalidate: [['finance']] });
async function onApprove(row: Session) {
  const r = await confirm({ title: `Approve ${row.sessionNo}?`, message: `Variance ${formatMoney(row.variance, cur.value)} will be posted to Cash over / short.`, confirmLabel: 'Approve' });
  if (r.confirmed) approve.mutate(row.id);
}
</script>
<template>
  <div class="page">
    <UiPageHeader title="Cash register" description="Open with a float, sell, record pay-ins and pay-outs, then count the drawer. Variances need a manager's approval." />
    <UiPermissionGate permission="cash_sessions.operate">
      <UiCard v-if="!s" title="Open the register" class="mb">
        <div class="open-row">
          <UiFormField label="Opening float (cash in drawer)"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="float" :currency="cur" /></template></UiFormField>
          <UiButton variant="primary" :icon="PlayCircle" :loading="open.isPending.value" @click="open.mutate(undefined)">Open register</UiButton>
        </div>
      </UiCard>
      <UiCard v-else :title="`${s.sessionNo} · open`" :description="`Opened ${formatDateTime(s.openedAt, session.timezone)} · ${s.accountName}`" class="mb">
        <template #actions>
          <UiButton size="sm" :icon="ArrowDownLeft" @click="Object.assign(move, { movementType: 'pay_in', amount: '', reason: '', counterAccountId: null }); moveOpen = true">Pay in</UiButton>
          <UiButton size="sm" :icon="ArrowUpRight" @click="Object.assign(move, { movementType: 'pay_out', amount: '', reason: '', counterAccountId: null }); moveOpen = true">Pay out</UiButton>
          <UiButton size="sm" variant="primary" :icon="Lock" @click="counted = ''; note = ''; closeOpen = true">Close & count</UiButton>
        </template>
        <div class="live">
          <div><span>Float</span><strong>{{ formatMoney(s.openingFloat, cur) }}</strong></div>
          <div><span>Cash sales</span><strong class="num-pos">+{{ formatMoney(s.live?.cashSales, cur) }}</strong></div>
          <div><span>Cash refunds</span><strong class="num-neg">−{{ formatMoney(s.live?.refunds, cur) }}</strong></div>
          <div><span>Pay-ins / outs</span><strong>{{ formatMoney(sub(s.live?.payIns ?? 0, s.live?.payOuts ?? 0).toFixed(4), cur) }}</strong></div>
          <div class="expected"><span>Expected in drawer</span><strong>{{ formatMoney(s.live?.expectedCash, cur) }}</strong></div>
        </div>
      </UiCard>
    </UiPermissionGate>
    <UiCard title="Register history" flush>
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
        <UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="move.amount" :currency="cur" /></template></UiFormField>
        <UiFormField label="Reason" required><template #default="{ id }"><UiTextInput :id="id" v-model="move.reason" placeholder="Ice delivery" /></template></UiFormField>
        <UiFormField label="Account" hint="Default: Miscellaneous expenses"><template #default="{ id }"><UiSelect :id="id" v-model="move.counterAccountId" :options="accounts.options()" placeholder="Default" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="moveOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!move.amount || !move.reason" :loading="doMove.isPending.value" @click="doMove.mutate(undefined)">Record</UiButton></template>
    </UiModal>
    <UiModal v-model:open="closeOpen" title="Count the drawer" :description="`Expected ${formatMoney(s?.live?.expectedCash, cur)}`" size="sm">
      <div class="ui-stack">
        <UiFormField label="Cash counted"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="counted" :currency="cur" autofocus /></template></UiFormField>
        <UiAlert v-if="variance !== null" :tone="variance.eq(0) ? 'success' : 'warning'">{{ variance.eq(0) ? 'The drawer balances.' : `${variance.gt(0) ? 'Over' : 'Short'} by ${formatMoney(variance.abs().toFixed(4), cur)}. A manager reviews variances above the threshold.` }}</UiAlert>
        <UiFormField label="Note"><template #default="{ id }"><UiTextarea :id="id" v-model="note" :rows="2" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="closeOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="counted === ''" :loading="close.isPending.value" @click="close.mutate(undefined)">Close register</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.open-row { display: flex; align-items: flex-end; gap: var(--space-3); max-width: 520px; }
.live { display: grid; grid-template-columns: repeat(5, 1fr); gap: var(--space-3); }
.live div { display: flex; flex-direction: column; gap: 2px; padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); }
.live span { color: var(--text-muted); font-size: var(--text-sm); }
.live strong { font-size: var(--text-lg); font-variant-numeric: tabular-nums; }
.live .expected { background: var(--primary-soft); }
@media (max-width: 900px) { .live { grid-template-columns: repeat(2, 1fr); } }
</style>
