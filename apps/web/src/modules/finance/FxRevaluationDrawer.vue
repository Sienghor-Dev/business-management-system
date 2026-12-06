<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { RefreshCw } from 'lucide-vue-next';
import { UiAlert, UiButton, UiDataTable, UiDecimalInput, UiDrawer, UiFormField, formatDate, formatDateTime, formatMoney, useConfirm } from '@bms/ui';
import { dec } from '@bms/shared';
import { api, errorMessage } from '@/app/api';
import { useApiMutation } from '@/app/query';
import { useSession } from '@/app/session';

/** Month-end revaluation of foreign-currency balances (Plan B5). */
interface Rate { currency: string; from: string; to: string; rate: string | null; rateDate: string | null; source: 'saved' | 'entered' | 'missing' }
interface Line { accountCode: string; accountName: string; partyName: string | null; currency: string; foreignBalance: string; bookBalance: string; revaluedBalance: string | null; adjustment: string | null }
interface Preview { periodName: string; periodStatus: string; date: string; baseCurrency: string; rates: Rate[]; missingRates: string[]; lines: Line[]; totalAdjustment: string; history: { id: string; revaluationDate: string; totalAdjustment: string; createdAt: string; createdBy: string | null; rates: Record<string, { from: string; to: string; rate: string }> }[] }

const props = defineProps<{ period: { id: string; name: string } | null }>();
const emit = defineEmits<{ close: []; posted: [] }>();
const session = useSession();
const confirm = useConfirm();
const data = ref<Preview | null>(null);
const loading = ref(false);
const error = ref('');
/** Closing rates as typed, per currency ("1 USD = [4100] KHR"). */
const rates = ref<Record<string, string>>({});
const base = computed(() => data.value?.baseCurrency ?? session.currency);

async function load(entered = false) {
  if (!props.period) return;
  loading.value = true;
  error.value = '';
  try {
    const body = Object.entries(rates.value).filter(([, v]) => Number(v) > 0).map(([currency, rate]) => ({ currency, rate }));
    const r = entered ? await api.post<{ data: Preview }>(`/finance/periods/${props.period.id}/fx-revaluation/preview`, { rates: body }) : await api.get<{ data: Preview }>(`/finance/periods/${props.period.id}/fx-revaluation`);
    data.value = r.data;
    if (!entered) rates.value = Object.fromEntries(r.data.rates.map((q) => [q.currency, q.rate ? String(Number(q.rate)) : '']));
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
watch(() => props.period?.id, (id) => {
  data.value = null;
  rates.value = {};
  if (id) void load();
}, { immediate: true });
let t: ReturnType<typeof setTimeout>;
function onRate(currency: string, v: string) {
  rates.value = { ...rates.value, [currency]: v };
  clearTimeout(t);
  t = setTimeout(() => void load(true), 300);
}

const total = computed(() => dec(data.value?.totalAdjustment ?? 0));
/** Every balance has a rate, the period is open, and something is not yet at the closing rate. */
const canPost = computed(() => {
  const d = data.value;
  return !!d && d.periodStatus === 'open' && d.lines.every((l) => l.adjustment !== null) && d.lines.some((l) => !dec(l.adjustment!).eq(0));
});
const post = useApiMutation(
  () => api.post<{ data: Preview }>(`/finance/periods/${props.period!.id}/fx-revaluation`, { rates: Object.entries(rates.value).filter(([, v]) => Number(v) > 0).map(([currency, rate]) => ({ currency, rate })) }),
  { success: 'Foreign balances revalued', invalidate: [['finance']], onSuccess: (r) => { data.value = r.data; emit('posted'); } },
);
async function onPost() {
  const word = total.value.gte(0) ? 'gain' : 'loss';
  const r = await confirm({
    title: `Post unrealised ${word} of ${formatMoney(total.value.abs().toFixed(4), base.value)}?`,
    message: `Posted on ${formatDate(data.value!.date)} to Exchange gain/loss, and reversed automatically on the next day so next month starts from the original amounts.`,
    confirmLabel: 'Post revaluation',
  });
  if (r.confirmed) post.mutate(undefined);
}
const party = (l: Line) => (l.partyName ? `${l.accountName} · ${l.partyName}` : l.accountName);
</script>
<template>
  <UiDrawer :open="!!period" :title="`Revalue foreign balances — ${period?.name ?? ''}`" description="Values money held or owed in another currency at the closing rate. The difference is an unrealised exchange gain or loss." width="720px" @update:open="(v) => !v && emit('close')">
    <div class="ui-stack">
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <template v-if="data">
        <UiAlert v-if="!data.lines.length" tone="info">No foreign-currency balances on {{ formatDate(data.date) }}: nothing to revalue.</UiAlert>
        <template v-else>
          <div class="rates">
            <UiFormField v-for="q in data.rates" :key="q.currency" :label="`Closing rate on ${formatDate(data.date)}: 1 ${q.from} =`" :hint="q.source === 'saved' ? `Saved rate of ${formatDate(q.rateDate)}` : q.source === 'missing' ? 'No rate saved: enter the official closing rate' : 'Entered for this revaluation'">
              <template #default="{ id }"><UiDecimalInput :id="id" :model-value="rates[q.currency] ?? ''" :suffix="q.to" :aria-label="`Closing rate ${q.currency}`" @update:model-value="(v) => onRate(q.currency, v ?? '')" /></template>
            </UiFormField>
          </div>
          <UiDataTable
            :columns="[{ key: 'account', label: 'Balance' }, { key: 'foreignBalance', label: 'In currency', align: 'right' }, { key: 'bookBalance', label: 'Book value', align: 'right', hideBelow: 'sm' }, { key: 'revaluedBalance', label: 'At closing rate', align: 'right', hideBelow: 'sm' }, { key: 'adjustment', label: 'Difference', align: 'right' }]"
            :rows="data.lines" :loading="loading" dense
          >
            <template #cell-account="{ row }"><span class="cell-title">{{ party(row) }}</span><div class="cell-sub mono">{{ row.accountCode }}</div></template>
            <template #cell-foreignBalance="{ row }">{{ formatMoney(row.foreignBalance, row.currency) }}</template>
            <template #cell-bookBalance="{ row }">{{ formatMoney(row.bookBalance, base) }}</template>
            <template #cell-revaluedBalance="{ row }">{{ row.revaluedBalance ? formatMoney(row.revaluedBalance, base) : '—' }}</template>
            <template #cell-adjustment="{ row }"><span v-if="row.adjustment" :class="Number(row.adjustment) > 0 ? 'num-pos' : Number(row.adjustment) < 0 ? 'num-neg' : 'subtle'">{{ formatMoney(row.adjustment, base, { sign: true }) }}</span><span v-else class="subtle">needs rate</span></template>
          </UiDataTable>
          <div class="result" :class="{ gain: total.gt(0), loss: total.lt(0) }">
            <span>{{ total.eq(0) ? 'Already at the closing rate' : total.gt(0) ? 'Unrealised exchange gain' : 'Unrealised exchange loss' }}</span>
            <strong class="tabular">{{ formatMoney(total.abs().toFixed(4), base) }}</strong>
          </div>
          <p class="muted small">Posted on {{ formatDate(data.date) }} and reversed on the next day. Running it again in this period posts only what is still different.</p>
        </template>
        <section v-if="data.history.length" class="history">
          <h3>Earlier revaluations</h3>
          <ul>
            <li v-for="h in data.history" :key="h.id"><span>{{ formatDateTime(h.createdAt, session.timezone) }} · {{ h.createdBy }}</span><span class="tabular">{{ Object.values(h.rates).map((r) => `1 ${r.from} = ${Number(r.rate)} ${r.to}`).join(', ') }} → {{ formatMoney(h.totalAdjustment, base, { sign: true }) }}</span></li>
          </ul>
        </section>
      </template>
    </div>
    <template #footer>
      <UiButton @click="emit('close')">Close</UiButton>
      <UiButton v-if="data?.lines.length" variant="primary" :icon="RefreshCw" :disabled="!canPost || loading || data.periodStatus !== 'open'" :loading="post.isPending.value" @click="onPost">Post revaluation</UiButton>
    </template>
  </UiDrawer>
</template>
<style scoped>
.rates { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 260px), 1fr)); gap: var(--space-3); }
.result { display: flex; justify-content: space-between; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius-lg); background: var(--surface-sunken); }
.result strong { font-size: var(--text-lg); }
.result.gain { background: var(--success-soft); color: var(--success-text); }
.result.loss { background: var(--warning-soft); color: var(--warning-text); }
.small { font-size: var(--text-sm); }
.history h3 { font-size: var(--text-md); margin-bottom: var(--space-2); }
.history ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: var(--text-sm); }
.history li { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2); padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); }
</style>
