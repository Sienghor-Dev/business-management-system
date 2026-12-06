<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { CheckCircle2, Lock, LockOpen, Plus, RefreshCw, Trash2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiDataTable, UiDatePicker, UiDrawer, UiFormField, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiTabs, formatDate, formatDateTime, formatMoney, useConfirm } from '@bms/ui';
import { add, dec, mul } from '@bms/shared';
import { api, type Paged } from '@/app/api';
import { useAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Product } from '@/app/types';
import ProductPicker from '@/components/ProductPicker.vue';
import UncostedStockAlert from './UncostedStockAlert.vue';
import FxRevaluationDrawer from './FxRevaluationDrawer.vue';

const session = useSession();
const confirm = useConfirm();
const accounts = useAccounts();
const cur = computed(() => session.currency);
const tab = ref(session.can('opening_balances.manage') ? 'opening' : 'periods');

interface Validation { totalDebit: string; totalCredit: string; inventoryValue: string; difference: string; accountingEquation: { assets: string; liabilities: string; equity: string; balanced: boolean }; issues: { severity: string; code: string; message: string }[]; canPost: boolean }
interface Opening { batch: { id: string; asOfDate: string; status: string; postedAt: string | null } | null; lines: { accountId: string; debit: string; credit: string; partyType: string | null; partyId: string | null }[]; inventory: { productId: string; productName: string; sku: string; quantity: string; unitCost: string; value: string }[]; validation: Validation | null }
const opening = useApiQuery(['finance', 'opening'], () => api.get<{ data: Opening }>('/finance/opening-balances').then((r) => r.data));
const ob = reactive({ asOfDate: '', lines: [] as { accountId: string | null; debit: string; credit: string }[], inventory: [] as { productId: string; name: string; quantity: string; unitCost: string }[] });
watch(opening.data, (d) => {
  if (!d) return;
  ob.asOfDate = d.batch?.asOfDate ?? new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  ob.lines = d.lines.length ? d.lines.map((l) => ({ accountId: l.accountId, debit: Number(l.debit) ? String(Number(l.debit)) : '', credit: Number(l.credit) ? String(Number(l.credit)) : '' })) : [{ accountId: null, debit: '', credit: '' }];
  ob.inventory = d.inventory.map((i) => ({ productId: i.productId, name: i.productName, quantity: i.quantity, unitCost: String(Number(i.unitCost)) }));
}, { immediate: true });
const posted = computed(() => opening.data.value?.batch?.status === 'posted');
const save = useApiMutation(() => api.put('/finance/opening-balances', { asOfDate: ob.asOfDate, lines: ob.lines.filter((l) => l.accountId && (l.debit || l.credit)).map((l) => ({ accountId: l.accountId, debit: l.debit || '0', credit: l.credit || '0' })), inventory: ob.inventory.filter((i) => i.unitCost !== '').map((i) => ({ productId: i.productId, unitCost: i.unitCost })) }), { success: 'Draft saved and validated', invalidate: [['finance', 'opening']] });
const post = useApiMutation((toEquity: boolean) => api.post('/finance/opening-balances/post', { balanceDifferenceToEquity: toEquity }), { success: 'Opening balances posted', invalidate: [['finance']] });
async function onPost() {
  const v = opening.data.value?.validation;
  const diff = Number(v?.difference ?? 0);
  if (diff !== 0) {
    const r = await confirm({ title: 'Opening balances do not balance', message: `They differ by ${formatMoney(dec(v?.difference ?? 0).abs().toFixed(4), cur.value)}. Post the difference to Opening balance equity? It is better to correct the figures.`, confirmLabel: 'Post difference to equity', tone: 'danger' });
    if (!r.confirmed) return;
    return post.mutate(true);
  }
  if ((await confirm({ title: 'Post opening balances?', message: 'This creates the opening journal and values your stock. It cannot be edited afterwards.', confirmLabel: 'Post' })).confirmed) post.mutate(false);
}
async function addProduct(p: Product) {
  if (!ob.inventory.some((i) => i.productId === p.id)) ob.inventory.push({ productId: p.id, name: p.name, quantity: p.onHand ?? '0', unitCost: p.lastPurchaseCost ? String(Number(p.lastPurchaseCost)) : '' });
}
/** Products in stock with no cost — the ones whose sales currently post no cost of goods sold. */
async function addUncosted() {
  const r = await api.get<{ data: { products: { productId: string; name: string; quantity: string }[] } }>('/finance/inventory/uncosted', { limit: 500 });
  for (const p of r.data.products) if (!ob.inventory.some((i) => i.productId === p.productId)) ob.inventory.push({ productId: p.productId, name: p.name, quantity: p.quantity, unitCost: '' });
}
// Arriving from the "Set their cost" warning: list them straight away, once the draft has loaded.
const route = useRoute();
let addedFromLink = false;
watch(opening.data, (d) => {
  if (!d || addedFromLink || route.query.value !== 'uncosted' || d.batch?.status === 'posted') return;
  addedFromLink = true;
  tab.value = 'opening';
  void addUncosted();
}, { immediate: true });
async function addAllStock() {
  const r = await api.get<Paged<Product>>('/products', { pageSize: 200, includeVariantParents: false, stock: 'all', status: 'active' });
  for (const p of r.data.filter((x) => x.trackInventory && Number(x.onHand) > 0)) await addProduct(p);
}

interface Period { id: string; name: string; startDate: string; endDate: string; status: string; closedAt: string | null; events: { action: string; reason: string | null; at: string; actor: string }[] }
const periods = useApiQuery(['finance', 'periods'], () => api.get<{ data: Period[] }>('/finance/periods').then((r) => r.data), { enabled: () => tab.value === 'periods' });
const checkFor = ref<Period | null>(null);
const checklist = useApiQuery(computed(() => ['finance', 'checklist', checkFor.value?.id]), () => api.get<{ data: { items: { key: string; label: string; status: string; detail: string }[]; trialBalance: { totals: Record<string, string> } } }>(`/finance/periods/${checkFor.value!.id}/checklist`).then((r) => r.data), { enabled: () => !!checkFor.value });
const ack = ref(false);
const closePeriod = useApiMutation(() => api.post(`/finance/periods/${checkFor.value!.id}/close`, { acknowledgeWarnings: ack.value }), { success: 'Period closed', invalidate: [['finance']], onSuccess: () => (checkFor.value = null) });
const reopen = useApiMutation(({ id, reason }: { id: string; reason: string }) => api.post(`/finance/periods/${id}/reopen`, { reason }), { success: 'Period reopened', invalidate: [['finance']] });
async function onReopen(p: Period) {
  const r = await confirm({ title: `Reopen ${p.name}?`, message: 'Postings into this period become possible again. The reason is kept in the audit log.', confirmLabel: 'Reopen', tone: 'danger', requireReason: true });
  if (r.confirmed) reopen.mutate({ id: p.id, reason: r.reason });
}
// B5: foreign-currency revaluation, from a period row or from the close checklist (which reopens after).
const revalueFor = ref<Period | null>(null);
let backToChecklist: Period | null = null;
function revalueFromChecklist() {
  backToChecklist = checkFor.value;
  revalueFor.value = checkFor.value;
  checkFor.value = null;
}
function closeRevaluation() {
  revalueFor.value = null;
  if (backToChecklist) {
    checkFor.value = backToChecklist;
    backToChecklist = null;
  }
}
const hasErrors = computed(() => checklist.data.value?.items.some((i) => i.status === 'error'));
const hasWarnings = computed(() => checklist.data.value?.items.some((i) => i.status === 'warning'));
</script>
<template>
  <div class="page">
    <UiPageHeader title="Opening balances & closing" description="Start your books from a known position, then lock each month once it's reviewed." />
    <UiTabs v-model="tab" :tabs="[{ key: 'opening', label: 'Opening balances' }, { key: 'periods', label: 'Accounting periods' }]" class="mb" />
    <template v-if="tab === 'opening'">
      <UncostedStockAlert v-if="!posted" here @add="addUncosted" />
      <UiAlert v-if="posted" tone="success" title="Opening balances posted" class="mb">Posted {{ formatDateTime(opening.data.value?.batch?.postedAt, session.timezone) }} as of {{ formatDate(opening.data.value?.batch?.asOfDate) }}. Use journal entries for corrections.</UiAlert>
      <div class="split">
        <div class="ui-stack">
          <UiCard title="Account balances" description="Cash, bank, receivables, payables, assets, loans and equity as of the start date.">
            <UiFormField label="As of (books start date)" class="narrow"><template #default="{ id }"><UiDatePicker :id="id" v-model="ob.asOfDate" :disabled="posted" /></template></UiFormField>
            <div v-for="(l, i) in ob.lines" :key="i" class="obline">
              <UiSelect v-model="l.accountId" :options="accounts.options(['asset', 'liability', 'equity'])" placeholder="Account" aria-label="Account" :disabled="posted" />
              <UiCurrencyInput v-model="l.debit" :currency="cur" placeholder="Debit" aria-label="Debit" :disabled="posted" />
              <UiCurrencyInput v-model="l.credit" :currency="cur" placeholder="Credit" aria-label="Credit" :disabled="posted" />
              <UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove" :disabled="posted" @click="ob.lines.splice(i, 1)" />
            </div>
            <UiButton v-if="!posted" variant="ghost" :icon="Plus" @click="ob.lines.push({ accountId: null, debit: '', credit: '' })">Add account</UiButton>
          </UiCard>
          <UiCard title="Inventory valuation" description="Give a unit cost to stock already on hand (received before Finance).">
            <div v-if="!posted" class="toolbar mb"><ProductPicker stock-only placeholder="Add a product…" class="grow" @select="addProduct" /><UiButton @click="addAllStock">Add all stocked</UiButton></div>
            <div v-for="(i, k) in ob.inventory" :key="i.productId" class="obline inv">
              <span>{{ i.name }} <span class="muted">× {{ Number(i.quantity) }}</span></span>
              <UiCurrencyInput v-model="i.unitCost" :currency="cur" aria-label="Unit cost" :disabled="posted" />
              <span class="tabular">{{ formatMoney(mul(i.quantity, i.unitCost || 0).toFixed(4), cur) }}</span>
              <UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove" :disabled="posted" @click="ob.inventory.splice(k, 1)" />
            </div>
          </UiCard>
        </div>
        <UiCard title="Validation" class="sticky">
          <template v-if="opening.data.value?.validation">
            <dl class="kv">
              <dt>Debits (incl. inventory)</dt><dd class="tabular">{{ formatMoney(opening.data.value.validation.totalDebit, cur) }}</dd>
              <dt>Credits</dt><dd class="tabular">{{ formatMoney(opening.data.value.validation.totalCredit, cur) }}</dd>
              <dt>Difference</dt><dd class="tabular" :class="Number(opening.data.value.validation.difference) ? 'num-neg' : 'num-pos'">{{ formatMoney(opening.data.value.validation.difference, cur) }}</dd>
              <dt>Assets</dt><dd class="tabular">{{ formatMoney(opening.data.value.validation.accountingEquation.assets, cur) }}</dd>
              <dt>Liabilities + equity</dt><dd class="tabular">{{ formatMoney(add(opening.data.value.validation.accountingEquation.liabilities, opening.data.value.validation.accountingEquation.equity).toFixed(4), cur) }}</dd>
            </dl>
            <ul class="issues"><li v-for="i in opening.data.value.validation.issues" :key="i.message" :class="i.severity">{{ i.message }}</li><li v-if="!opening.data.value.validation.issues.length" class="ok"><CheckCircle2 class="i" /> Balanced and complete</li></ul>
          </template>
          <p v-else class="muted">Save a draft to validate.</p>
          <div v-if="!posted" class="actions"><UiPermissionGate permission="opening_balances.manage"><UiButton :loading="save.isPending.value" @click="save.mutate(undefined)">Save & validate</UiButton><UiButton variant="primary" :disabled="!opening.data.value?.validation?.canPost" :loading="post.isPending.value" @click="onPost">Post</UiButton></UiPermissionGate></div>
        </UiCard>
      </div>
    </template>
    <UiCard v-else flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Period' }, { key: 'range', label: 'Dates', hideBelow: 'sm' }, { key: 'status', label: 'Status' }, { key: 'last', label: 'Last change', hideBelow: 'md' }, { key: 'act', label: '' }]" :rows="periods.data.value" :loading="periods.isLoading.value">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span></template>
        <template #cell-range="{ row }"><span class="muted">{{ formatDate(row.startDate) }} – {{ formatDate(row.endDate) }}</span></template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status === 'closed' ? 'closed' : 'open'" /></template>
        <template #cell-last="{ row }"><span v-if="row.events[0]" class="muted">{{ row.events[0].action === 'close' ? 'Closed' : 'Reopened' }} by {{ row.events[0].actor }}<template v-if="row.events[0].reason"> — {{ row.events[0].reason }}</template></span></template>
        <template #cell-act="{ row }">
          <UiPermissionGate permission="periods.close"><div class="row-acts"><UiButton v-if="row.status === 'open'" size="sm" variant="ghost" :icon="RefreshCw" @click="revalueFor = row">Revalue…</UiButton><UiButton v-if="row.status === 'open'" size="sm" :icon="Lock" @click="ack = false; checkFor = row">Close…</UiButton></div></UiPermissionGate>
          <UiPermissionGate permission="periods.reopen"><UiButton v-if="row.status === 'closed'" size="sm" variant="ghost" :icon="LockOpen" @click="onReopen(row)">Reopen</UiButton></UiPermissionGate>
        </template>
      </UiDataTable>
    </UiCard>
    <UiDrawer :open="!!checkFor" :title="`Close ${checkFor?.name ?? ''}`" description="Review the checklist. Closed periods reject new postings." width="560px" @update:open="(v) => !v && (checkFor = null)">
      <ul v-if="checklist.data.value" class="check">
        <li v-for="i in checklist.data.value.items" :key="i.key" :class="i.status"><UiStatusBadge :status="i.status === 'ok' ? 'ok' : i.status === 'warning' ? 'pending' : 'rejected'" :label="i.status" /><div><strong>{{ i.label }}</strong><p class="muted">{{ i.detail }}</p><UiButton v-if="i.key === 'fx_revaluation'" size="sm" :icon="RefreshCw" class="fx-btn" @click="revalueFromChecklist">{{ i.status === 'ok' ? 'View revaluation' : 'Revalue now' }}</UiButton></div></li>
      </ul>
      <UiCheckbox v-if="hasWarnings && !hasErrors" v-model="ack" label="I have reviewed the warnings" class="ack" />
      <template #footer><UiButton @click="checkFor = null">Cancel</UiButton><UiButton variant="primary" :icon="Lock" :disabled="hasErrors || (hasWarnings && !ack)" :loading="closePeriod.isPending.value" @click="closePeriod.mutate(undefined)">Close period</UiButton></template>
    </UiDrawer>
    <FxRevaluationDrawer :period="revalueFor" @close="closeRevaluation" />
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-4); }
.narrow { max-width: 240px; margin-bottom: var(--space-4); }
.obline { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) auto; gap: var(--space-2); margin-bottom: var(--space-2); align-items: center; }
.obline.inv { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr) auto; }
.obline > * { min-width: 0; }
/* Phones: the account (or product) gets its own row; amounts and the remove button share the next. */
@media (max-width: 640px) {
  .obline, .obline.inv { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto; padding-bottom: var(--space-2); border-bottom: 1px solid var(--border); }
  .obline > :first-child { grid-column: 1 / -1; }
}
.grow { flex: 1; }
.sticky { position: sticky; top: calc(var(--topbar-h) + 16px); align-self: start; }
.issues { list-style: none; margin: var(--space-4) 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: var(--text-sm); }
.issues .error { color: var(--danger-text); }
.issues .warning { color: var(--warning-text); }
.issues .ok { color: var(--success-text); display: flex; gap: 6px; align-items: center; }
.i { width: 15px; height: 15px; }
.actions { display: flex; gap: var(--space-2); justify-content: flex-end; }
.check { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-3); }
.check li { display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); }
.ack { margin-top: var(--space-4); }
.row-acts { display: flex; gap: var(--space-2); justify-content: flex-end; flex-wrap: wrap; }
.fx-btn { margin-top: var(--space-2); }
</style>
