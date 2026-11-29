<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { FileClock } from 'lucide-vue-next';
import { UiCard, UiDataTable, UiDatePicker, UiDrawer, UiEmptyState, UiFilterPanel, UiPageHeader, UiPagination, UiSearchInput, UiSelect, formatDateTime } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface Log { id: string; action: string; entityType: string; entityId: string | null; summary: string; changes: unknown; actorName: string | null; actorEmail: string | null; ipAddress: string | null; userAgent: string | null; requestId: string | null; createdAt: string }
const session = useSession();
const search = ref('');
const entityType = ref<string | null>(null);
const from = ref<string | null>(null);
const to = ref<string | null>(null);
const page = ref(1);
watch([search, entityType, from, to], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 40, search: search.value, entityType: entityType.value, from: from.value, to: to.value }));
const logs = useApiQuery(computed(() => ['audit', query.value]), () => api.get<Paged<Log>>('/audit-logs', query.value), { keepPrevious: true });
const selected = ref<Log | null>(null);
const ENTITIES = ['sale', 'product', 'stock_operation', 'stock_count', 'stock_transfer', 'member', 'role', 'organization', 'organization_settings', 'subscription', 'category', 'location', 'exchange_rate', 'journal_entry', 'purchase', 'expense', 'payroll_run', 'accounting_period'];
</script>
<template>
  <div class="page">
    <UiPageHeader title="Audit log" description="An append-only record of who changed what, and when. Entries cannot be edited or deleted." />
    <UiCard flush :padded="false">
      <UiFilterPanel :active-count="[entityType, from, to].filter(Boolean).length" @clear="entityType = from = to = null">
        <template #search><UiSearchInput v-model="search" placeholder="Search activity" /></template>
        <UiSelect v-model="entityType" :options="ENTITIES.map((e) => ({ value: e, label: e.replace(/_/g, ' ') }))" placeholder="All records" aria-label="Record type" />
        <UiDatePicker v-model="from" aria-label="From" />
        <UiDatePicker v-model="to" aria-label="To" />
      </UiFilterPanel>
      <UiDataTable :columns="[{ key: 'createdAt', label: 'When', width: '190px' }, { key: 'actorName', label: 'Who', hideBelow: 'sm' }, { key: 'summary', label: 'What' }]" :rows="logs.data.value?.data" :loading="logs.isFetching.value" clickable dense @row-click="(l) => (selected = l)">
        <template #cell-createdAt="{ row }"><span class="muted tabular">{{ formatDateTime(row.createdAt, session.timezone) }}</span></template>
        <template #cell-actorName="{ row }">{{ row.actorName ?? 'System' }}</template>
        <template #cell-summary="{ row }"><div>{{ row.summary }}</div><div class="cell-sub mono">{{ row.action }}</div></template>
        <template #empty><UiEmptyState :icon="FileClock" title="No activity found" /></template>
      </UiDataTable>
      <UiPagination v-if="logs.data.value?.meta.total" v-model:page="page" :page-size="40" :total="logs.data.value.meta.total" />
    </UiCard>
    <UiDrawer :open="!!selected" title="Audit entry" :description="selected?.action" @update:open="(v) => !v && (selected = null)">
      <dl v-if="selected" class="kv">
        <dt>When</dt><dd>{{ formatDateTime(selected.createdAt, session.timezone) }}</dd>
        <dt>Who</dt><dd>{{ selected.actorName ?? 'System' }} <span class="muted">{{ selected.actorEmail }}</span></dd>
        <dt>Record</dt><dd>{{ selected.entityType }} <span class="mono subtle">{{ selected.entityId }}</span></dd>
        <dt>Summary</dt><dd>{{ selected.summary }}</dd>
        <dt>IP address</dt><dd class="mono">{{ selected.ipAddress ?? '—' }}</dd>
        <dt>Request</dt><dd class="mono subtle">{{ selected.requestId ?? '—' }}</dd>
      </dl>
      <pre v-if="selected?.changes" class="changes">{{ JSON.stringify(selected.changes, null, 2) }}</pre>
    </UiDrawer>
  </div>
</template>
<style scoped>
.changes { margin-top: var(--space-5); padding: var(--space-4); border-radius: var(--radius-md); background: var(--surface-sunken); border: 1px solid var(--border); font-family: var(--font-mono); font-size: 12px; overflow: auto; max-height: 50vh; }
</style>
