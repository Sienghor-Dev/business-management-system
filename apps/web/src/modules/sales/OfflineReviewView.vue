<script setup lang="ts">
import { reactive, ref } from 'vue';
import { CheckCircle2, CloudOff } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiDataTable, UiEmptyState, UiFormField, UiModal, UiPageHeader, UiTextInput, UiTextarea, formatDateTime, formatMoney, formatQuantity } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

/** Offline selling (Advanced POS): synced sales with something to check, and sales the server could not record. */
interface Flagged { id: string; saleNo: string; offlineRef: string; soldAt: string; syncedAt: string; total: string; chargedTotal: string | null; flags: string[]; currency: string; cashierName: string }
interface Issue {
  id: string; offlineRef: string; soldAt: string; receivedAt: string; chargedTotal: string; reason: string; cashierName: string; customerName: string | null;
  lines: { productId: string; name: string; quantity: string; unitPrice: string | null }[]; payments: { method: string; amount: string; currency: string | null }[];
}
const session = useSession();
const money = (v: string | null | undefined, c = session.currency) => formatMoney(v ?? 0, c);
const review = useApiQuery(['sales', 'offline-review'], () => api.get<{ data: { flagged: Flagged[]; issues: Issue[] } }>('/sales/offline-review').then((r) => r.data));

const FLAG: Record<string, string> = {
  stock_below_zero: 'Stock went below zero',
  price_changed: 'Price changed while offline',
  total_differs: 'Total differs from what the till charged',
  register_closed: 'Register was closed before it synced',
  points_short: 'Customer no longer had the points used',
  void_failed: 'Voided on the till, but could not be voided here',
};
const methodLabel: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Transfer', qr: 'KHQR', other: 'Other', credit: 'Pay later' };

const checking = ref<Flagged | null>(null);
const checkNote = ref('');
const markChecked = useApiMutation(() => api.post(`/sales/${checking.value!.id}/offline-review`, { note: checkNote.value || null }), {
  success: 'Marked as checked',
  invalidate: [['sales']],
  onSuccess: () => (checking.value = null),
});

const resolving = ref<Issue | null>(null);
const resolve = reactive({ note: '' });
const resolveIssue = useApiMutation(() => api.post(`/sales/offline-issues/${resolving.value!.id}/resolve`, { note: resolve.note }), {
  success: 'Marked as dealt with',
  invalidate: [['sales']],
  onSuccess: () => (resolving.value = null),
});
const openResolve = (i: Issue) => {
  resolve.note = '';
  resolving.value = i;
};
const openCheck = (f: Flagged) => {
  checkNote.value = '';
  checking.value = f;
};
</script>
<template>
  <div class="page">
    <UiPageHeader title="Offline review" description="Sales made while a till was offline that need a manager's look." />

    <UiCard title="Not recorded" flush class="gap">
      <template #actions><span class="muted small">{{ review.data.value?.issues.length ?? 0 }} open</span></template>
      <p class="intro muted">The server could not record these sales. The customer has paid and has the goods: re-enter the sale by hand or settle it another way, then mark it as dealt with.</p>
      <UiDataTable
        :columns="[{ key: 'offlineRef', label: 'Offline receipt' }, { key: 'reason', label: 'Why' }, { key: 'chargedTotal', label: 'Charged', align: 'right' }, { key: 'act', label: '' }]"
        :rows="review.data.value?.issues" :loading="review.isLoading.value"
      >
        <template #cell-offlineRef="{ row }">
          <span class="cell-title mono">{{ row.offlineRef }}</span>
          <div class="cell-sub">{{ formatDateTime(row.soldAt, session.timezone) }} · {{ row.cashierName }}</div>
          <div class="cell-sub">{{ row.lines.map((l: Issue['lines'][number]) => `${formatQuantity(l.quantity)} × ${l.name}`).join(', ') }}<template v-if="row.customerName"> · {{ row.customerName }}</template></div>
        </template>
        <template #cell-reason="{ row }"><span class="reason">{{ row.reason }}</span></template>
        <template #cell-chargedTotal="{ row }">
          <span class="tabular">{{ money(row.chargedTotal) }}</span>
          <div class="cell-sub">{{ row.payments.map((p: Issue['payments'][number]) => `${methodLabel[p.method] ?? p.method} ${money(p.amount, p.currency ?? session.currency)}`).join(' + ') }}</div>
        </template>
        <template #cell-act="{ row }"><UiButton size="sm" @click="openResolve(row)">Dealt with</UiButton></template>
        <template #empty><UiEmptyState :icon="CheckCircle2" title="Nothing waiting" description="Every offline sale was recorded." compact /></template>
      </UiDataTable>
    </UiCard>

    <UiCard title="Recorded, to check" flush>
      <template #actions><span class="muted small">{{ review.data.value?.flagged.length ?? 0 }} to check</span></template>
      <UiDataTable
        :columns="[{ key: 'saleNo', label: 'Sale' }, { key: 'flags', label: 'What to check' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'act', label: '' }]"
        :rows="review.data.value?.flagged" :loading="review.isLoading.value"
      >
        <template #cell-saleNo="{ row }">
          <RouterLink :to="`/sales/${row.id}`" class="cell-title mono">{{ row.saleNo }}</RouterLink>
          <div class="cell-sub">{{ row.offlineRef }} · sold {{ formatDateTime(row.soldAt, session.timezone) }} · {{ row.cashierName }}</div>
        </template>
        <template #cell-flags="{ row }"><ul class="flags"><li v-for="f in row.flags" :key="f">{{ FLAG[f] ?? f }}</li></ul></template>
        <template #cell-total="{ row }">
          <span class="tabular">{{ money(row.total, row.currency) }}</span>
          <div v-if="row.chargedTotal && Number(row.chargedTotal) !== Number(row.total)" class="cell-sub">till charged {{ money(row.chargedTotal, row.currency) }}</div>
        </template>
        <template #cell-act="{ row }"><UiButton size="sm" @click="openCheck(row)">Checked</UiButton></template>
        <template #empty><UiEmptyState :icon="CloudOff" title="Nothing to check" description="Offline sales that synced with a difference show here." compact /></template>
      </UiDataTable>
    </UiCard>

    <UiModal :open="!!checking" :title="`Checked ${checking?.saleNo ?? ''}`" size="sm" @update:open="(v) => !v && (checking = null)">
      <UiFormField label="Note (optional)"><template #default="{ id }"><UiTextInput :id="id" v-model="checkNote" placeholder="e.g. Stock counted, price list updated" /></template></UiFormField>
      <template #footer><UiButton @click="checking = null">Cancel</UiButton><UiButton variant="primary" :loading="markChecked.isPending.value" @click="markChecked.mutate(undefined)">Mark as checked</UiButton></template>
    </UiModal>

    <UiModal :open="!!resolving" :title="`Dealt with ${resolving?.offlineRef ?? ''}`" size="sm" @update:open="(v) => !v && (resolving = null)">
      <div class="ui-stack">
        <UiAlert tone="warning">This only closes the item; it does not record a sale. Re-enter the sale first if it should count.</UiAlert>
        <UiFormField label="What was done" required><template #default="{ id }"><UiTextarea :id="id" v-model="resolve.note" :rows="3" placeholder="e.g. Re-entered as SAL-000123 after reopening the period" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="resolving = null">Cancel</UiButton><UiButton variant="primary" :disabled="!resolve.note.trim()" :loading="resolveIssue.isPending.value" @click="resolveIssue.mutate(undefined)">Mark as dealt with</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.intro { margin: 0; padding: var(--space-3) var(--space-5); font-size: var(--text-sm); border-bottom: 1px solid var(--border); }
.small { font-size: var(--text-sm); }
.gap { margin-bottom: var(--space-5); }
.reason { color: var(--danger-text); }
.flags { margin: 0; padding-left: 1.1em; }
.flags li { margin: 2px 0; }
</style>
