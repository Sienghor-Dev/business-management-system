<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { useRoute } from 'vue-router';
import { CheckCheck, Save, X } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiDataTable, UiNumberInput, UiPageHeader, UiPermissionGate, UiSearchInput, UiSkeleton, UiStatusBadge, formatDateTime, formatQuantity, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import { ref } from 'vue';

interface Line { id: string; productId: string; productName: string; sku: string; barcode: string | null; expectedQuantity: string; countedQuantity: string | null; systemQuantityAtCompletion: string | null; adjustmentQuantity: string | null }
interface CountDetail { id: string; countNo: string; status: string; locationName: string; startedAt: string; completedAt: string | null; notes: string | null; lines: Line[] }
const route = useRoute();
const session = useSession();
const confirm = useConfirm();
const id = computed(() => route.params.id as string);
const count = useApiQuery(computed(() => ['stock', 'count', id.value]), () => api.get<{ data: CountDetail }>(`/stock/counts/${id.value}`).then((r) => r.data));
const entries = reactive<Record<string, string>>({});
watch(count.data, (c) => c?.lines.forEach((l) => (entries[l.productId] ??= l.countedQuantity !== null ? String(Number(l.countedQuantity)) : '')), { immediate: true });
const search = ref('');
const lines = computed(() => (count.data.value?.lines ?? []).filter((l) => !search.value || `${l.productName} ${l.sku} ${l.barcode ?? ''}`.toLowerCase().includes(search.value.toLowerCase())));
const editable = computed(() => count.data.value?.status === 'in_progress');
const counted = computed(() => Object.values(entries).filter((v) => v !== '').length);
const dirty = computed(() => count.data.value?.lines.filter((l) => entries[l.productId] !== '' && entries[l.productId] !== undefined && Number(entries[l.productId]) !== Number(l.countedQuantity ?? NaN)) ?? []);

const save = useApiMutation(() => api.put(`/stock/counts/${id.value}/lines`, { lines: dirty.value.map((l) => ({ productId: l.productId, countedQuantity: entries[l.productId] })) }), { success: 'Counts saved', invalidate: [['stock', 'count']] });
const complete = useApiMutation(() => api.post<{ data: { adjusted: number } }>(`/stock/counts/${id.value}/complete`), { success: (r) => `Count completed · ${r.data.adjusted} product(s) adjusted`, invalidate: [['stock'], ['products'], ['dashboard']] });
const cancel = useApiMutation(() => api.post(`/stock/counts/${id.value}/cancel`), { success: 'Count cancelled', invalidate: [['stock']] });

async function finish() {
  if (dirty.value.length) await save.mutateAsync(undefined);
  const r = await confirm({ title: 'Complete this count?', message: `Variances for ${counted.value} counted product(s) will be posted as stock adjustments, measured against stock at the moment you complete. Uncounted products are not changed.`, confirmLabel: 'Complete & post' });
  if (r.confirmed) complete.mutate(undefined);
}
async function abort() {
  const r = await confirm({ title: 'Cancel this count?', message: 'No stock will be changed.', confirmLabel: 'Cancel count', tone: 'danger' });
  if (r.confirmed) cancel.mutate(undefined);
}
const variance = (l: Line) => (entries[l.productId] === '' || entries[l.productId] === undefined ? null : Number(entries[l.productId]) - Number(l.expectedQuantity));
</script>
<template>
  <div class="page">
    <template v-if="count.data.value">
      <UiPageHeader :title="count.data.value.countNo" :description="`${count.data.value.locationName} · started ${formatDateTime(count.data.value.startedAt, session.timezone)}`" :breadcrumbs="[{ label: 'Stock counts', to: '/inventory/counts' }, { label: count.data.value.countNo }]">
        <template #badge><UiStatusBadge :status="count.data.value.status" /></template>
        <template v-if="editable" #actions>
          <UiPermissionGate permission="stock.count.approve"><UiButton :icon="X" @click="abort">Cancel count</UiButton></UiPermissionGate>
          <UiButton :icon="Save" :disabled="!dirty.length" :loading="save.isPending.value" @click="save.mutate(undefined)">Save ({{ dirty.length }})</UiButton>
          <UiPermissionGate permission="stock.count.approve"><UiButton variant="primary" :icon="CheckCheck" :disabled="!counted" :loading="complete.isPending.value" @click="finish">Complete count</UiButton></UiPermissionGate>
        </template>
      </UiPageHeader>
      <UiAlert v-if="editable" tone="info" class="mb">{{ counted }} of {{ count.data.value.lines.length }} products counted. Expected quantities are as of the start of the count — sales made meanwhile are taken into account on completion.</UiAlert>
      <UiCard flush :padded="false">
        <div class="pad"><UiSearchInput v-model="search" placeholder="Find product or scan barcode" hotkey /></div>
        <UiDataTable
          :columns="[{ key: 'productName', label: 'Product' }, { key: 'expected', label: 'Expected', align: 'right' }, { key: 'counted', label: 'Counted', align: 'right', width: '170px' }, { key: 'variance', label: editable ? 'Variance' : 'Adjustment', align: 'right' }]"
          :rows="lines"
          dense
        >
          <template #cell-productName="{ row }"><div class="cell-title">{{ row.productName }}</div><div class="cell-sub mono">{{ row.sku }}</div></template>
          <template #cell-expected="{ row }"><span class="muted">{{ formatQuantity(row.expectedQuantity) }}</span></template>
          <template #cell-counted="{ row }">
            <UiNumberInput v-if="editable" v-model="entries[row.productId]" :aria-label="`Counted ${row.productName}`" />
            <span v-else>{{ row.countedQuantity !== null ? formatQuantity(row.countedQuantity) : '—' }}</span>
          </template>
          <template #cell-variance="{ row }">
            <template v-if="editable"><span v-if="variance(row) !== null" :class="variance(row)! < 0 ? 'num-neg' : variance(row)! > 0 ? 'num-pos' : 'subtle'">{{ variance(row)! > 0 ? '+' : '' }}{{ formatQuantity(variance(row)) }}</span></template>
            <span v-else-if="row.adjustmentQuantity !== null" :class="Number(row.adjustmentQuantity) < 0 ? 'num-neg' : Number(row.adjustmentQuantity) > 0 ? 'num-pos' : 'subtle'">{{ Number(row.adjustmentQuantity) > 0 ? '+' : '' }}{{ formatQuantity(row.adjustmentQuantity) }}</span>
          </template>
        </UiDataTable>
      </UiCard>
    </template>
    <UiSkeleton v-else height="400px" />
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-4); }
.pad { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); max-width: 460px; }
</style>
