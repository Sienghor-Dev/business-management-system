<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Download, FileText, Plus, Printer, Trash2, Undo2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiDatePicker, UiDrawer, UiFilterPanel, UiFormField, UiModal, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, UiTabs, UiTextInput, formatDate, formatMoney, useConfirm } from '@bms/ui';
import { add, dec } from '@bms/shared';
import { api, type Paged } from '@/app/api';
import { today, useAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import { toCsvDownload } from './print';

const session = useSession();
const confirm = useConfirm();
const accounts = useAccounts();
const tab = ref('journals');
const cur = computed(() => session.currency);

// Journal list
interface Journal { id: string; entryNo: string; entryDate: string; entryType: string; sourceType: string | null; sourceRef: string | null; description: string; total: string; reversalOfId: string | null; reversedById: string | null }
const search = ref('');
const sourceType = ref<string | null>(null);
const from = ref<string | null>(null);
const to = ref<string | null>(null);
const page = ref(1);
watch([search, sourceType, from, to], () => (page.value = 1));
const jq = computed(() => ({ page: page.value, pageSize: 30, search: search.value, sourceType: sourceType.value, from: from.value, to: to.value }));
const journals = useApiQuery(computed(() => ['finance', 'journals', jq.value]), () => api.get<Paged<Journal>>('/finance/journals', jq.value), { keepPrevious: true, enabled: () => tab.value === 'journals' });
const SOURCES = ['sale', 'refund', 'purchase', 'purchase_receipt', 'purchase_return', 'bill_payment', 'expense', 'cash_transaction', 'cash_session', 'stock_operation', 'stock_count', 'customer_payment', 'payroll_run', 'employee_loan', 'opening_balance', 'accounting_period'];

const selected = ref<string | null>(null);
interface JournalDetail extends Journal { lines: { id: string; accountCode: string; accountName: string; debit: string; credit: string; description: string | null; partyType: string | null; currency: string; foreignDebit: string; foreignCredit: string; taxCode: string | null }[]; postedAt: string }
const detail = useApiQuery(computed(() => ['finance', 'journal', selected.value]), () => api.get<{ data: JournalDetail }>(`/finance/journals/${selected.value}`).then((r) => r.data), { enabled: () => !!selected.value });
const reverse = useApiMutation(({ id, reason }: { id: string; reason: string }) => api.post(`/finance/journals/${id}/reverse`, { reason }), { success: 'Reversal posted', invalidate: [['finance']], onSuccess: () => (selected.value = null) });
async function onReverse() {
  const r = await confirm({ title: `Reverse ${detail.data.value?.entryNo}?`, message: 'A mirror entry is posted today. The original stays in the ledger.', confirmLabel: 'Post reversal', requireReason: true });
  if (r.confirmed) reverse.mutate({ id: selected.value!, reason: r.reason });
}

// Manual journal
const manualOpen = ref(false);
const manual = reactive({ entryDate: today(session.timezone), description: '', lines: [] as { accountId: string | null; debit: string; credit: string; description: string }[] });
function openManual() {
  Object.assign(manual, { entryDate: today(session.timezone), description: '', lines: [{ accountId: null, debit: '', credit: '', description: '' }, { accountId: null, debit: '', credit: '', description: '' }] });
  manualOpen.value = true;
}
const totals = computed(() => ({ debit: manual.lines.reduce((s, l) => add(s, l.debit || 0), dec(0)), credit: manual.lines.reduce((s, l) => add(s, l.credit || 0), dec(0)) }));
const balanced = computed(() => totals.value.debit.eq(totals.value.credit) && totals.value.debit.gt(0));
const postManual = useApiMutation(() => api.post('/finance/journals', { entryDate: manual.entryDate, description: manual.description, lines: manual.lines.filter((l) => l.accountId && (l.debit || l.credit)).map((l) => ({ accountId: l.accountId, debit: l.debit || '0', credit: l.credit || '0', description: l.description || null })) }), {
  success: 'Journal posted', invalidate: [['finance']], onSuccess: () => (manualOpen.value = false),
});

// Trial balance
const tbFrom = ref(`${today(session.timezone).slice(0, 4)}-01-01`);
const tbTo = ref(today(session.timezone));
interface TbRow { accountId: string; code: string; name: string; openingDebit: string; openingCredit: string; periodDebit: string; periodCredit: string; closingDebit: string; closingCredit: string }
const tb = useApiQuery(computed(() => ['finance', 'tb', tbFrom.value, tbTo.value]), () => api.get<{ data: { rows: TbRow[]; totals: Record<string, string>; balanced: boolean } }>('/finance/trial-balance', { from: tbFrom.value, to: tbTo.value }).then((r) => r.data), { enabled: () => tab.value === 'trial' });

// General ledger
const glAccount = ref<string | null>(null);
const glFrom = ref(`${today(session.timezone).slice(0, 7)}-01`);
const glTo = ref(today(session.timezone));
interface GlLine { id: string; date: string; entryNo: string; entryId: string; entryDescription: string; description: string | null; debit: string; credit: string; balance: string }
const gl = useApiQuery(computed(() => ['finance', 'gl', glAccount.value, glFrom.value, glTo.value]), () => api.get<{ data: { openingBalance: string; closingBalance: string; lines: GlLine[]; account: { code: string; name: string } } }>('/finance/ledger', { accountId: glAccount.value, from: glFrom.value, to: glTo.value }).then((r) => r.data), { enabled: () => tab.value === 'ledger' && !!glAccount.value });
const printPage = () => window.print();
function exportTb() {
  if (!tb.data.value) return;
  toCsvDownload(`trial-balance-${tbTo.value}.csv`, ['code', 'account', 'opening_debit', 'opening_credit', 'period_debit', 'period_credit', 'closing_debit', 'closing_credit'], tb.data.value.rows.map((r) => [r.code, r.name, r.openingDebit, r.openingCredit, r.periodDebit, r.periodCredit, r.closingDebit, r.closingCredit]));
}
</script>
<template>
  <div class="page">
    <UiPageHeader title="Journal & ledger" description="Posted entries are permanent; corrections are reversals or adjustments.">
      <template #actions><UiPermissionGate permission="journals.manage"><UiButton variant="primary" :icon="Plus" @click="openManual">Manual journal</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[{ key: 'journals', label: 'Journal entries' }, { key: 'trial', label: 'Trial balance' }, { key: 'ledger', label: 'General ledger' }]" class="mb" />

    <UiCard v-if="tab === 'journals'" flush :padded="false">
      <UiFilterPanel :active-count="[sourceType, from, to].filter(Boolean).length" @clear="sourceType = from = to = null">
        <template #search><UiSearchInput v-model="search" placeholder="Entry no., description or reference" /></template>
        <UiSelect v-model="sourceType" :options="SOURCES.map((s) => ({ value: s, label: s.replace(/_/g, ' ') }))" placeholder="All sources" aria-label="Source" />
        <UiDatePicker v-model="from" aria-label="From" /><UiDatePicker v-model="to" aria-label="To" />
      </UiFilterPanel>
      <UiDataTable :columns="[{ key: 'entryNo', label: 'Entry' }, { key: 'entryDate', label: 'Date' }, { key: 'description', label: 'Description' }, { key: 'sourceType', label: 'Source', hideBelow: 'md' }, { key: 'total', label: 'Amount', align: 'right' }]" :rows="journals.data.value?.data" :loading="journals.isFetching.value" clickable dense @row-click="(j) => (selected = j.id)">
        <template #cell-entryNo="{ row }"><span class="mono cell-title">{{ row.entryNo }}</span> <UiStatusBadge v-if="row.reversedById" status="voided" label="Reversed" /><UiStatusBadge v-else-if="row.entryType !== 'system'" tone="info" :label="row.entryType" /></template>
        <template #cell-entryDate="{ row }">{{ formatDate(row.entryDate) }}</template>
        <template #cell-sourceType="{ row }"><span class="muted">{{ row.sourceType?.replace(/_/g, ' ') ?? 'manual' }}{{ row.sourceRef ? ` · ${row.sourceRef}` : '' }}</span></template>
        <template #cell-total="{ row }">{{ formatMoney(row.total, cur) }}</template>
      </UiDataTable>
      <UiPagination v-if="journals.data.value?.meta.total" v-model:page="page" :page-size="30" :total="journals.data.value.meta.total" />
    </UiCard>

    <UiCard v-else-if="tab === 'trial'" flush :padded="false" class="print-area">
      <div class="toolbar pad no-print">
        <UiDatePicker v-model="tbFrom" aria-label="From" /><span class="muted">to</span><UiDatePicker v-model="tbTo" aria-label="To" />
        <span class="spacer" />
        <UiStatusBadge v-if="tb.data.value" :status="tb.data.value.balanced ? 'ok' : 'rejected'" :label="tb.data.value.balanced ? 'Balanced' : 'Out of balance'" />
        <UiButton size="sm" :icon="Download" @click="exportTb">CSV</UiButton><UiButton size="sm" :icon="Printer" @click="printPage">Print</UiButton><UiButton size="sm" :icon="FileText" @click="api.download('/finance/trial-balance', { from: tbFrom, to: tbTo, format: 'pdf' }, `trial-balance-${tbTo}.pdf`)">PDF</UiButton>
      </div>
      <UiDataTable :columns="[{ key: 'name', label: 'Account' }, { key: 'periodDebit', label: 'Period debit', align: 'right', hideBelow: 'md' }, { key: 'periodCredit', label: 'Period credit', align: 'right', hideBelow: 'md' }, { key: 'closingDebit', label: 'Debit', align: 'right' }, { key: 'closingCredit', label: 'Credit', align: 'right' }]" :rows="tb.data.value?.rows" :row-key="(r) => r.accountId" :loading="tb.isFetching.value" dense clickable @row-click="(r) => { glAccount = r.accountId; tab = 'ledger'; }">
        <template #cell-name="{ row }"><span class="mono code">{{ row.code }}</span> {{ row.name }}</template>
        <template v-for="k in ['periodDebit', 'periodCredit', 'closingDebit', 'closingCredit']" :key="k" #[`cell-${k}`]="{ value }"><span :class="{ subtle: Number(value) === 0 }">{{ Number(value) === 0 ? '—' : formatMoney(value as string, cur) }}</span></template>
        <template #footer><tr><td>Total</td><td class="tabular hide-md" style="text-align:right">{{ formatMoney(tb.data.value?.totals.periodDebit, cur) }}</td><td class="tabular hide-md" style="text-align:right">{{ formatMoney(tb.data.value?.totals.periodCredit, cur) }}</td><td class="tabular" style="text-align:right">{{ formatMoney(tb.data.value?.totals.closingDebit, cur) }}</td><td class="tabular" style="text-align:right">{{ formatMoney(tb.data.value?.totals.closingCredit, cur) }}</td></tr></template>
      </UiDataTable>
    </UiCard>

    <UiCard v-else flush :padded="false">
      <div class="toolbar pad">
        <UiSelect v-model="glAccount" :options="accounts.options()" placeholder="Choose an account" aria-label="Account" style="min-width: 280px" />
        <UiDatePicker v-model="glFrom" aria-label="From" /><span class="muted">to</span><UiDatePicker v-model="glTo" aria-label="To" />
      </div>
      <template v-if="gl.data.value">
        <div class="gl-head"><span>Opening balance</span><strong class="tabular">{{ formatMoney(gl.data.value.openingBalance, cur) }}</strong></div>
        <UiDataTable :columns="[{ key: 'date', label: 'Date' }, { key: 'entryNo', label: 'Entry' }, { key: 'entryDescription', label: 'Description' }, { key: 'debit', label: 'Debit', align: 'right' }, { key: 'credit', label: 'Credit', align: 'right' }, { key: 'balance', label: 'Balance', align: 'right' }]" :rows="gl.data.value.lines" dense clickable empty-title="No postings in this range" @row-click="(l) => (selected = l.entryId)">
          <template #cell-date="{ row }">{{ formatDate(row.date) }}</template>
          <template #cell-entryNo="{ row }"><span class="mono">{{ row.entryNo }}</span></template>
          <template #cell-entryDescription="{ row }">{{ row.entryDescription }}<div v-if="row.description" class="cell-sub">{{ row.description }}</div></template>
          <template #cell-debit="{ row }">{{ Number(row.debit) ? formatMoney(row.debit, cur) : '' }}</template>
          <template #cell-credit="{ row }">{{ Number(row.credit) ? formatMoney(row.credit, cur) : '' }}</template>
          <template #cell-balance="{ row }"><strong>{{ formatMoney(row.balance, cur) }}</strong></template>
        </UiDataTable>
        <div class="gl-head"><span>Closing balance</span><strong class="tabular">{{ formatMoney(gl.data.value.closingBalance, cur) }}</strong></div>
      </template>
      <p v-else class="pad muted">Choose an account to see its ledger.</p>
    </UiCard>

    <UiDrawer :open="!!selected" :title="detail.data.value?.entryNo ?? 'Journal entry'" :description="detail.data.value ? `${formatDate(detail.data.value.entryDate)} · ${detail.data.value.description}` : ''" width="640px" @update:open="(v) => !v && (selected = null)">
      <template v-if="detail.data.value">
        <UiAlert v-if="detail.data.value.reversedById" tone="warning" class="mb">This entry has been reversed.</UiAlert>
        <UiDataTable :columns="[{ key: 'account', label: 'Account' }, { key: 'debit', label: 'Debit', align: 'right' }, { key: 'credit', label: 'Credit', align: 'right' }]" :rows="detail.data.value.lines" dense>
          <template #cell-account="{ row }"><span class="mono code">{{ row.accountCode }}</span> {{ row.accountName }}<div v-if="row.description || row.taxCode" class="cell-sub">{{ row.description }}{{ row.taxCode ? ` · ${row.taxCode}` : '' }}{{ row.currency !== cur ? ` · ${formatMoney(Number(row.foreignDebit) || Number(row.foreignCredit), row.currency)}` : '' }}</div></template>
          <template #cell-debit="{ row }">{{ Number(row.debit) ? formatMoney(row.debit, cur) : '' }}</template>
          <template #cell-credit="{ row }">{{ Number(row.credit) ? formatMoney(row.credit, cur) : '' }}</template>
        </UiDataTable>
      </template>
      <template #footer><UiPermissionGate permission="journals.post"><UiButton v-if="detail.data.value && !detail.data.value.reversedById && detail.data.value.entryType !== 'reversal'" :icon="Undo2" :loading="reverse.isPending.value" @click="onReverse">Reverse</UiButton></UiPermissionGate></template>
    </UiDrawer>

    <UiModal v-model:open="manualOpen" title="Manual journal entry" description="Debits must equal credits. Posting is permanent." size="xl">
      <div class="ui-stack">
        <div class="form-grid">
          <UiFormField label="Date" required><template #default="{ id }"><UiDatePicker :id="id" v-model="manual.entryDate" /></template></UiFormField>
          <UiFormField label="Description" required><template #default="{ id }"><UiTextInput :id="id" v-model="manual.description" /></template></UiFormField>
        </div>
        <div v-for="(l, i) in manual.lines" :key="i" class="jline">
          <UiSelect v-model="l.accountId" :options="accounts.options()" placeholder="Account" aria-label="Account" />
          <UiCurrencyInput v-model="l.debit" :currency="cur" aria-label="Debit" placeholder="Debit" @update:model-value="(v) => v && (l.credit = '')" />
          <UiCurrencyInput v-model="l.credit" :currency="cur" aria-label="Credit" placeholder="Credit" @update:model-value="(v) => v && (l.debit = '')" />
          <UiTextInput v-model="l.description" placeholder="Line note" aria-label="Line note" />
          <UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove line" :disabled="manual.lines.length <= 2" @click="manual.lines.splice(i, 1)" />
        </div>
        <UiButton variant="ghost" :icon="Plus" @click="manual.lines.push({ accountId: null, debit: '', credit: '', description: '' })">Add line</UiButton>
        <div class="balance" :class="{ ok: balanced }"><span>Debits {{ formatMoney(totals.debit.toString(), cur) }}</span><span>Credits {{ formatMoney(totals.credit.toString(), cur) }}</span><strong>{{ balanced ? 'Balanced' : `Difference ${formatMoney(totals.debit.minus(totals.credit).abs().toString(), cur)}` }}</strong></div>
      </div>
      <template #footer><UiButton @click="manualOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!balanced || !manual.description" :loading="postManual.isPending.value" @click="postManual.mutate(undefined)">Post entry</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.pad { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.code { color: var(--text-subtle); margin-right: 6px; }
.gl-head { display: flex; justify-content: space-between; padding: var(--space-3) var(--space-4); background: var(--surface-sunken); border-bottom: 1px solid var(--border); }
.jline { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.4fr) auto; gap: var(--space-2); }
.balance { display: flex; gap: var(--space-5); justify-content: flex-end; padding: var(--space-3) var(--space-4); border-radius: var(--radius-md); background: var(--warning-soft); color: var(--warning-text); }
.balance.ok { background: var(--success-soft); color: var(--success-text); }
@media (max-width: 900px) { .jline { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
</style>
