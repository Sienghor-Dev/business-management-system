<script setup lang="ts">
import { useRouter } from 'vue-router';
import { UiButton, UiCard, UiDataTable, UiPageHeader, UiStatusBadge, formatDateTime } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';

interface Req { r: { id: string; organizationId: string; status: string; note: string | null; createdAt: string }; organizationName: string; planName: string; planCode: string }
const router = useRouter();
const reqs = useApiQuery(['platform', 'requests'], () => api.get<{ data: Req[] }>('/platform/requests').then((r) => r.data));
const resolve = useApiMutation(({ id, status }: { id: string; status: string }) => api.post(`/platform/requests/${id}/resolve`, { status }), { success: 'Request updated', invalidate: [['platform']] });
</script>
<template>
  <div class="page">
    <UiPageHeader title="Activation requests" description="Businesses asking to activate paid modules. Assign the plan on the business page, then mark the request fulfilled." />
    <UiCard flush :padded="false">
      <UiDataTable :columns="[{ key: 'createdAt', label: 'Requested' }, { key: 'org', label: 'Business' }, { key: 'plan', label: 'Plan' }, { key: 'note', label: 'Note', hideBelow: 'md' }, { key: 'status', label: 'Status' }, { key: 'actions', label: '' }]" :rows="reqs.data.value" :row-key="(r) => r.r.id" :loading="reqs.isLoading.value" empty-title="No requests">
        <template #cell-createdAt="{ row }"><span class="muted">{{ formatDateTime(row.r.createdAt) }}</span></template>
        <template #cell-org="{ row }"><button type="button" class="ui-link-button" @click="router.push(`/platform/organizations/${row.r.organizationId}`)">{{ row.organizationName }}</button></template>
        <template #cell-plan="{ row }">{{ row.planName }}</template>
        <template #cell-note="{ row }"><span class="muted">{{ row.r.note ?? '—' }}</span></template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.r.status" /></template>
        <template #cell-actions="{ row }"><div v-if="row.r.status === 'open'" class="toolbar"><UiButton size="sm" @click="resolve.mutate({ id: row.r.id, status: 'rejected' })">Reject</UiButton><UiButton size="sm" variant="primary" @click="resolve.mutate({ id: row.r.id, status: 'fulfilled' })">Mark fulfilled</UiButton></div></template>
      </UiDataTable>
    </UiCard>
  </div>
</template>
