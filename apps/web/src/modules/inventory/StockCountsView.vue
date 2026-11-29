<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { ClipboardList, Plus } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiEmptyState, UiFormField, UiModal, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiTextarea, formatDateTime } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, Location } from '@/app/types';

interface Count { id: string; countNo: string; status: string; locationName: string; notes: string | null; startedAt: string; completedAt: string | null }
const router = useRouter();
const session = useSession();
const counts = useApiQuery(['stock', 'counts'], () => api.get<{ data: Count[] }>('/stock/counts').then((r) => r.data));
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));
const open = ref(false);
const form = reactive({ categoryId: null as string | null, locationId: null as string | null, notes: '' });
const start = useApiMutation(() => api.post<{ data: Count }>('/stock/counts', { categoryId: form.categoryId, locationId: form.locationId ?? undefined, notes: form.notes || null }), {
  success: (r) => `${r.data.countNo} started`,
  invalidate: [['stock']],
  onSuccess: (r) => router.push(`/inventory/counts/${r.data.id}`),
});
</script>
<template>
  <div class="page">
    <UiPageHeader title="Stock counts" description="Count what's physically on the shelf; variances are posted as adjustments when the count is approved.">
      <template #actions><UiPermissionGate permission="stock.count"><UiButton variant="primary" :icon="Plus" @click="open = true">Start a count</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <UiCard flush :padded="false">
      <UiDataTable
        :columns="[{ key: 'countNo', label: 'Count' }, { key: 'locationName', label: 'Location' }, { key: 'startedAt', label: 'Started', hideBelow: 'sm' }, { key: 'completedAt', label: 'Completed', hideBelow: 'md' }, { key: 'status', label: 'Status' }]"
        :rows="counts.data.value"
        :loading="counts.isLoading.value"
        clickable
        @row-click="(c) => router.push(`/inventory/counts/${c.id}`)"
      >
        <template #cell-countNo="{ row }"><span class="cell-title mono">{{ row.countNo }}</span><div v-if="row.notes" class="cell-sub">{{ row.notes }}</div></template>
        <template #cell-startedAt="{ row }">{{ formatDateTime(row.startedAt, session.timezone) }}</template>
        <template #cell-completedAt="{ row }">{{ row.completedAt ? formatDateTime(row.completedAt, session.timezone) : '—' }}</template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /></template>
        <template #empty><UiEmptyState :icon="ClipboardList" title="No stock counts yet" description="Regular counts keep your system quantities honest." /></template>
      </UiDataTable>
    </UiCard>
    <UiModal v-model:open="open" title="Start a stock count" description="Current system quantities are snapshotted for reference." size="sm">
      <div class="ui-stack">
        <UiFormField v-if="(locations.data.value?.length ?? 0) > 1" label="Location"><template #default="{ id }"><UiSelect :id="id" v-model="form.locationId" :options="(locations.data.value ?? []).map((l) => ({ value: l.id, label: l.name }))" placeholder="Default location" /></template></UiFormField>
        <UiFormField label="Scope" hint="Count everything, or one category (and its sub-categories)."><template #default="{ id }"><UiSelect :id="id" v-model="form.categoryId" :options="(categories.data.value ?? []).map((c) => ({ value: c.id, label: c.name }))" placeholder="All products" /></template></UiFormField>
        <UiFormField label="Notes"><template #default="{ id }"><UiTextarea :id="id" v-model="form.notes" :rows="2" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton variant="primary" :loading="start.isPending.value" @click="start.mutate(undefined)">Start count</UiButton></template>
    </UiModal>
  </div>
</template>
