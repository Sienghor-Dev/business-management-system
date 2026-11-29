<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Ban, CheckCircle2, Plus, Trash2 } from 'lucide-vue-next';
import { ALL_FEATURE_CODES } from '@bms/contracts';
import { UiButton, UiCard, UiDataTable, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiSelect, UiStatusBadge, UiTextInput, UiTextarea, formatDate, formatDateTime, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';

interface Sub { id: string; planCode: string; planName: string; status: string; currentPeriodEnd: string | null; trialEndsAt: string | null; graceEndsAt: string | null; createdAt: string }
interface Detail { organization: { id: string; name: string; slug: string; status: string; createdAt: string; baseCurrency: string }; subscriptions: Sub[]; events: { id: string; eventType: string; fromStatus: string | null; toStatus: string | null; planName: string; note: string | null; createdAt: string }[]; overrides: { id: string; featureCode: string; mode: string; expiresAt: string | null; reason: string }[]; entitlements: { features: Record<string, string>; limits: Record<string, number | null> } }
interface Plan { code: string; name: string; trialDays: number; status: string }
const route = useRoute();
const confirm = useConfirm();
const id = computed(() => route.params.id as string);
const q = useApiQuery(computed(() => ['platform', 'org', id.value]), () => api.get<{ data: Detail }>(`/platform/organizations/${id.value}`).then((r) => r.data));
const plans = useApiQuery(['platform', 'plans'], () => api.get<{ data: Plan[] }>('/platform/plans').then((r) => r.data));
const d = computed(() => q.data.value);
const TRANSITIONS: Record<string, string[]> = { free: ['cancelled', 'expired'], pending: ['trial', 'active', 'cancelled'], trial: ['active', 'cancelled', 'expired'], active: ['past_due', 'cancelled', 'expired'], past_due: ['active', 'grace_period', 'cancelled', 'expired'], grace_period: ['active', 'cancelled', 'expired'], cancelled: ['active', 'expired'], expired: [] };

const assignOpen = ref(false);
const assign = reactive({ planCode: 'finance', status: 'active', periodMonths: '1', trialDays: '', note: '' });
const doAssign = useApiMutation(() => api.post(`/platform/organizations/${id.value}/subscriptions`, { planCode: assign.planCode, status: assign.status, periodMonths: Number(assign.periodMonths) || 1, trialDays: assign.trialDays ? Number(assign.trialDays) : undefined, note: assign.note || null }), { success: 'Subscription updated', invalidate: [['platform']], onSuccess: () => (assignOpen.value = false) });
const changeStatus = useApiMutation(({ sub, status, note }: { sub: Sub; status: string; note: string }) => api.patch(`/platform/organizations/${id.value}/subscriptions/${sub.id}`, { status, note }), { success: 'Status changed', invalidate: [['platform']] });
async function setStatus(sub: Sub, status: string) {
  const r = await confirm({ title: `Change ${sub.planName} to ${status.replace('_', ' ')}?`, message: 'Data is never deleted. Lapsed modules become read-only.', confirmLabel: 'Change status', requireReason: true, reasonLabel: 'Note (kept in history)', tone: ['expired', 'cancelled'].includes(status) ? 'danger' : 'primary' });
  if (r.confirmed) changeStatus.mutate({ sub, status, note: r.reason });
}
const ovOpen = ref(false);
const ov = reactive({ featureCode: ALL_FEATURE_CODES[0] as string, mode: 'grant', expiresAt: '', reason: '' });
const saveOv = useApiMutation(() => api.put(`/platform/organizations/${id.value}/overrides`, { ...ov, expiresAt: ov.expiresAt ? new Date(ov.expiresAt).toISOString() : null }), { success: 'Override saved', invalidate: [['platform']], onSuccess: () => (ovOpen.value = false) });
const removeOv = useApiMutation((oid: string) => api.delete(`/platform/organizations/${id.value}/overrides/${oid}`), { success: 'Override removed', invalidate: [['platform']] });
const setOrg = useApiMutation(({ status, reason }: { status: string; reason: string }) => api.post(`/platform/organizations/${id.value}/status`, { status, reason }), { success: 'Business updated', invalidate: [['platform']] });
async function toggleOrg() {
  const suspend = d.value?.organization.status === 'active';
  const r = await confirm({ title: suspend ? 'Suspend this business?' : 'Reactivate this business?', message: suspend ? 'All members lose access until reactivated. No data is deleted.' : undefined, confirmLabel: suspend ? 'Suspend' : 'Reactivate', tone: suspend ? 'danger' : 'primary', requireReason: true });
  if (r.confirmed) setOrg.mutate({ status: suspend ? 'suspended' : 'active', reason: r.reason });
}
</script>
<template>
  <div class="page">
    <template v-if="d">
      <UiPageHeader :title="d.organization.name" :description="`${d.organization.slug} · joined ${formatDate(d.organization.createdAt)}`" :breadcrumbs="[{ label: 'Businesses', to: '/platform' }, { label: d.organization.name }]">
        <template #badge><UiStatusBadge :status="d.organization.status" /></template>
        <template #actions>
          <UiButton :icon="d.organization.status === 'active' ? Ban : CheckCircle2" @click="toggleOrg">{{ d.organization.status === 'active' ? 'Suspend' : 'Reactivate' }}</UiButton>
          <UiButton variant="primary" :icon="Plus" @click="assignOpen = true">Assign plan</UiButton>
        </template>
      </UiPageHeader>
      <div class="split">
        <div class="ui-stack">
          <UiCard title="Subscriptions" flush>
            <UiDataTable :columns="[{ key: 'planName', label: 'Plan' }, { key: 'status', label: 'Status' }, { key: 'period', label: 'Period / trial' }, { key: 'actions', label: '' }]" :rows="d.subscriptions">
              <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /></template>
              <template #cell-period="{ row }"><span class="muted">{{ row.trialEndsAt ? `Trial to ${formatDate(row.trialEndsAt)}` : row.graceEndsAt ? `Grace to ${formatDate(row.graceEndsAt)}` : row.currentPeriodEnd ? `Until ${formatDate(row.currentPeriodEnd)}` : '—' }}</span></template>
              <template #cell-actions="{ row }"><UiSelect :model-value="null" :options="(TRANSITIONS[row.status] ?? []).map((s) => ({ value: s, label: `→ ${s.replace('_', ' ')}` }))" placeholder="Change…" aria-label="Change status" :disabled="!TRANSITIONS[row.status]?.length" @update:model-value="(s) => s && setStatus(row, s)" /></template>
            </UiDataTable>
          </UiCard>
          <UiCard title="History" flush>
            <UiDataTable :columns="[{ key: 'createdAt', label: 'When' }, { key: 'planName', label: 'Plan' }, { key: 'change', label: 'Change' }, { key: 'note', label: 'Note', hideBelow: 'md' }]" :rows="d.events" dense>
              <template #cell-createdAt="{ row }"><span class="muted">{{ formatDateTime(row.createdAt) }}</span></template>
              <template #cell-change="{ row }">{{ row.eventType.replace(/_/g, ' ') }} <span class="muted">{{ row.fromStatus ?? '' }} → {{ row.toStatus ?? '' }}</span></template>
            </UiDataTable>
          </UiCard>
        </div>
        <div class="ui-stack">
          <UiCard title="Effective entitlements">
            <ul class="ents"><li v-for="(v, k) in d.entitlements.features" :key="k"><span class="mono">{{ k }}</span><UiStatusBadge :status="v === 'full' ? 'active' : v" :label="v === 'full' ? 'full' : 'read only'" /></li></ul>
            <ul class="ents mt"><li v-for="(v, k) in d.entitlements.limits" :key="k"><span class="mono">{{ k }}</span><strong>{{ v ?? 'Unlimited' }}</strong></li></ul>
          </UiCard>
          <UiCard title="Feature overrides" description="Grant or revoke individual features (e.g. extended trials, support).">
            <template #actions><UiButton size="sm" :icon="Plus" @click="ovOpen = true">Add</UiButton></template>
            <ul class="ents"><li v-for="o in d.overrides" :key="o.id"><span><span class="mono">{{ o.featureCode }}</span> <UiStatusBadge :status="o.mode === 'grant' ? 'active' : 'rejected'" :label="o.mode" /><br /><span class="cell-sub">{{ o.reason }}{{ o.expiresAt ? ` · until ${formatDate(o.expiresAt)}` : '' }}</span></span><UiButton size="sm" variant="ghost" icon-only :icon="Trash2" label="Remove" @click="removeOv.mutate(o.id)" /></li><li v-if="!d.overrides.length" class="muted">None</li></ul>
          </UiCard>
        </div>
      </div>
    </template>
    <UiModal v-model:open="assignOpen" title="Assign plan" description="Manual billing: activate after payment is received." size="sm">
      <div class="ui-stack">
        <UiFormField label="Plan"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="assign.planCode" :options="(plans.data.value ?? []).filter((p) => p.status === 'active').map((p) => ({ value: p.code, label: p.name }))" /></template></UiFormField>
        <UiFormField label="Status"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="assign.status" :options="[{ value: 'active', label: 'Active (paid)' }, { value: 'trial', label: 'Trial' }, { value: 'pending', label: 'Pending' }]" /></template></UiFormField>
        <UiFormField v-if="assign.status === 'active'" label="Period (months)"><template #default="{ id: fid }"><UiNumberInput :id="fid" v-model="assign.periodMonths" :decimals="0" /></template></UiFormField>
        <UiFormField v-if="assign.status === 'trial'" label="Trial days" hint="Blank = plan default"><template #default="{ id: fid }"><UiNumberInput :id="fid" v-model="assign.trialDays" :decimals="0" /></template></UiFormField>
        <UiFormField label="Note"><template #default="{ id: fid }"><UiTextarea :id="fid" v-model="assign.note" :rows="2" placeholder="Invoice no., payment reference" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="assignOpen = false">Cancel</UiButton><UiButton variant="primary" :loading="doAssign.isPending.value" @click="doAssign.mutate(undefined)">Save</UiButton></template>
    </UiModal>
    <UiModal v-model:open="ovOpen" title="Feature override" size="sm">
      <div class="ui-stack">
        <UiFormField label="Feature"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="ov.featureCode" :options="ALL_FEATURE_CODES.map((c) => ({ value: c, label: c }))" /></template></UiFormField>
        <UiFormField label="Mode"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="ov.mode" :options="[{ value: 'grant', label: 'Grant' }, { value: 'revoke', label: 'Revoke (read-only)' }]" /></template></UiFormField>
        <UiFormField label="Expires" hint="Optional"><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="ov.expiresAt" type="date" /></template></UiFormField>
        <UiFormField label="Reason" required><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="ov.reason" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="ovOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!ov.reason" :loading="saveOv.isPending.value" @click="saveOv.mutate(undefined)">Save</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.ents { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; font-size: var(--text-sm); }
.ents li { display: flex; justify-content: space-between; align-items: center; gap: var(--space-2); }
.mt { margin-top: var(--space-4); padding-top: var(--space-4); border-top: 1px solid var(--border); }
</style>
