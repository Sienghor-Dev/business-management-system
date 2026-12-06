<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { UiButton, UiCard, UiDataTable, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiStatusBadge, UiTextarea, formatDateTime, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';

interface Req { r: { id: string; organizationId: string; status: string; note: string | null; createdAt: string; resolvedAt: string | null }; organizationName: string; planName: string; planCode: string }
const router = useRouter();
const confirm = useConfirm();
const reqs = useApiQuery(['platform', 'requests'], () => api.get<{ data: Req[] }>('/platform/requests').then((r) => r.data));

const approving = ref<Req | null>(null);
const form = reactive({ periodMonths: '1', note: '' });
function openApprove(row: Req) {
  approving.value = row;
  form.periodMonths = '1';
  form.note = '';
}
const approve = useApiMutation(
  () => api.post(`/platform/requests/${approving.value!.r.id}/approve`, { periodMonths: Number(form.periodMonths) || 1, note: form.note || null }),
  { success: 'Plan activated — the business can use it now', invalidate: [['platform']], onSuccess: () => (approving.value = null) },
);
const reject = useApiMutation((id: string) => api.post(`/platform/requests/${id}/resolve`, { status: 'rejected' }), { success: 'Request rejected', invalidate: [['platform']] });
async function doReject(row: Req) {
  const r = await confirm({ title: `Reject ${row.planName} for ${row.organizationName}?`, message: 'Nothing is activated. The business can send a new request later.', confirmLabel: 'Reject', tone: 'danger' });
  if (r.confirmed) reject.mutate(row.r.id);
}
</script>
<template>
  <div class="page">
    <UiPageHeader title="Activation requests" description="Businesses asking to activate paid plans. Once payment is received, approve to activate the plan immediately." />
    <UiCard flush :padded="false">
      <UiDataTable :columns="[{ key: 'createdAt', label: 'Requested' }, { key: 'org', label: 'Business' }, { key: 'plan', label: 'Plan' }, { key: 'note', label: 'Note', hideBelow: 'md' }, { key: 'status', label: 'Status' }, { key: 'actions', label: '' }]" :rows="reqs.data.value" :row-key="(r) => r.r.id" :loading="reqs.isLoading.value" empty-title="No requests">
        <template #cell-createdAt="{ row }"><span class="muted">{{ formatDateTime(row.r.createdAt) }}</span></template>
        <template #cell-org="{ row }"><button type="button" class="ui-link-button" @click="router.push(`/platform/organizations/${row.r.organizationId}`)">{{ row.organizationName }}</button></template>
        <template #cell-plan="{ row }">{{ row.planName }}</template>
        <template #cell-note="{ row }"><span class="muted">{{ row.r.note ?? '—' }}</span></template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.r.status" /></template>
        <template #cell-actions="{ row }"><div v-if="row.r.status === 'open'" class="toolbar"><UiButton size="sm" @click="doReject(row)">Reject</UiButton><UiButton size="sm" variant="primary" @click="openApprove(row)">Approve &amp; activate</UiButton></div></template>
      </UiDataTable>
    </UiCard>
    <UiModal :open="!!approving" :title="`Activate ${approving?.planName ?? ''}`" :description="approving ? `For ${approving.organizationName}. Manual billing: approve once payment is received.` : ''" size="sm" @update:open="(v) => !v && (approving = null)">
      <div class="ui-stack">
        <UiFormField label="Paid period (months)"><template #default="{ id: fid }"><UiNumberInput :id="fid" v-model="form.periodMonths" :decimals="0" /></template></UiFormField>
        <UiFormField label="Payment reference" hint="Optional — kept in the subscription history"><template #default="{ id: fid }"><UiTextarea :id="fid" v-model="form.note" :rows="2" placeholder="Invoice no., ABA/bank transfer ref" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="approving = null">Cancel</UiButton><UiButton variant="primary" :loading="approve.isPending.value" @click="approve.mutate(undefined)">Approve &amp; activate</UiButton></template>
    </UiModal>
  </div>
</template>
