<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Plus, ShieldCheck } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiDatePicker, UiFormField, UiModal, UiNumberInput, UiPermissionGate, UiSelect, UiStatusBadge, UiTextarea, UiTextInput, formatDate, formatDateTime, formatMoney, formatPercent } from '@bms/ui';
import { api } from '@/app/api';
import { today, type ContributionVersion, type SourceReference } from '@/app/finance';
import { useApiMutation } from '@/app/query';
import { useSession } from '@/app/session';
import SourceReferencesEditor from './SourceReferencesEditor.vue';

/**
 * NSSF contribution schemes as effective-dated versions (Phase 8, F-05/F-11). Payroll picks the
 * version in force for the contribution period; versions are only added going forward, never edited.
 */
const props = defineProps<{ versions: ContributionVersion[] }>();
const session = useSession();
const now = today(session.timezone);

const schemes = computed(() => {
  const byCode = new Map<string, ContributionVersion[]>();
  for (const v of props.versions) byCode.set(v.code, [...(byCode.get(v.code) ?? []), v]);
  return [...byCode.entries()].map(([code, list]) => {
    const versions = [...list].sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom));
    return { code, name: versions[0]!.name, currency: versions[0]!.currency, versions, current: versions.find((v) => v.effectiveFrom <= now && (!v.effectiveTo || v.effectiveTo >= now)) ?? null };
  });
});
const pending = computed(() => props.versions.filter((v) => v.verificationStatus !== 'verified').length);
const inForce = (v: ContributionVersion) => v.effectiveFrom <= now && (!v.effectiveTo || v.effectiveTo >= now);
const period = (v: ContributionVersion) => `${formatDate(v.effectiveFrom)} – ${v.effectiveTo ? formatDate(v.effectiveTo) : 'open'}`;
const methodLabel = (m: string) => (m === 'capped_actual_wage' ? 'Actual wage within floor and ceiling' : m.replace(/_/g, ' '));

// New version
const versionFor = ref<{ code: string; name: string; currency: string } | null>(null);
const version = reactive({ employeeRate: '', employerRate: '', wageFloor: '', wageCeiling: '', effectiveFrom: '', legalReference: '', notes: '', sourceReferences: [] as SourceReference[] });
function openVersion(s: { code: string; name: string; currency: string; versions: ContributionVersion[] }) {
  const latest = s.versions[0]!;
  Object.assign(version, {
    employeeRate: String(Number(latest.employeeRate)), employerRate: String(Number(latest.employerRate)), wageFloor: latest.wageFloor ? String(Number(latest.wageFloor)) : '', wageCeiling: latest.wageCeiling ? String(Number(latest.wageCeiling)) : '',
    effectiveFrom: '', legalReference: latest.legalReference ?? '', notes: '', sourceReferences: latest.sourceReferences.map((r) => ({ ...r })),
  });
  versionFor.value = s;
}
const addVersion = useApiMutation(
  () => api.post(`/finance/tax/contributions/${encodeURIComponent(versionFor.value!.code)}/versions`, {
    employeeRate: version.employeeRate, employerRate: version.employerRate, wageFloor: version.wageFloor || null, wageCeiling: version.wageCeiling || null, effectiveFrom: version.effectiveFrom,
    legalReference: version.legalReference, notes: version.notes || null, sourceReferences: version.sourceReferences.filter((r) => r.title.trim()),
  }),
  { success: 'New version added — pending adviser verification', invalidate: [['finance', 'tax']], onSuccess: () => (versionFor.value = null) },
);

// Verification
const verifying = ref<ContributionVersion | null>(null);
const verification = reactive({ status: 'verified' as 'verified' | 'pending_adviser_verification', note: '' });
function openVerify(v: ContributionVersion) {
  Object.assign(verification, { status: v.verificationStatus === 'verified' ? 'pending_adviser_verification' : 'verified', note: '' });
  verifying.value = v;
}
const verify = useApiMutation(() => api.post(`/finance/tax/contributions/${verifying.value!.id}/verification`, { ...verification }), {
  success: (r) => ((r as { data?: { verificationStatus?: string } }).data?.verificationStatus === 'verified' ? 'Marked as verified' : 'Marked as pending verification'),
  invalidate: [['finance', 'tax']], onSuccess: () => (verifying.value = null),
});
</script>
<template>
  <div class="ui-stack">
    <UiAlert v-if="pending" tone="warning" title="Pending payroll adviser review">
      {{ pending }} NSSF version{{ pending === 1 ? ' is' : 's are' }} not yet verified. Contributions are calculated on the actual wage within the floor and ceiling; earlier NSSF rules (Prakas 449) used an assumed-wage table. Ask your adviser to confirm the method and rates, then record the review on each version.
    </UiAlert>
    <UiCard v-for="s in schemes" :key="s.code" :title="s.name" :description="s.current ? `In force: employee ${formatPercent(s.current.employeeRate)} · employer ${formatPercent(s.current.employerRate)}` : 'No version in force today'" flush>
      <template #actions><UiPermissionGate permission="tax.manage"><UiButton size="sm" :icon="Plus" @click="openVersion(s)">New version</UiButton></UiPermissionGate></template>
      <UiDataTable
        :columns="[{ key: 'period', label: 'Contribution period' }, { key: 'employeeRate', label: 'Employee', align: 'right' }, { key: 'employerRate', label: 'Employer', align: 'right' }, { key: 'wage', label: 'Wage floor / ceiling', align: 'right', hideBelow: 'md' }, { key: 'verificationStatus', label: 'Review' }, { key: 'act', label: '' }]"
        :rows="s.versions" dense
      >
        <template #cell-period="{ row }">
          <span class="cell-title">{{ period(row) }}</span> <UiStatusBadge v-if="inForce(row)" tone="primary" label="in force" :dot="false" />
          <div class="cell-sub">{{ row.legalReference }}</div>
          <div v-if="row.sourceReferences.length" class="cell-sub sources">
            <template v-for="(r, i) in row.sourceReferences" :key="i"><a v-if="r.url" :href="r.url" target="_blank" rel="noopener noreferrer">{{ r.reference ?? r.title }}</a><span v-else>{{ r.reference ?? r.title }}</span><span class="subtle"> ({{ r.kind }})</span><span v-if="i < row.sourceReferences.length - 1">, </span></template>
          </div>
          <div class="cell-sub">Method: {{ methodLabel(row.calculationMethod) }}</div>
        </template>
        <template #cell-employeeRate="{ row }">{{ formatPercent(row.employeeRate) }}</template>
        <template #cell-employerRate="{ row }">{{ formatPercent(row.employerRate) }}</template>
        <template #cell-wage="{ row }">{{ row.wageFloor ? formatMoney(row.wageFloor, row.currency) : '—' }} / {{ row.wageCeiling ? formatMoney(row.wageCeiling, row.currency) : '—' }}</template>
        <template #cell-verificationStatus="{ row }">
          <UiStatusBadge :tone="row.verificationStatus === 'verified' ? 'success' : 'warning'" :label="row.verificationStatus === 'verified' ? 'verified' : 'pending review'" />
          <div v-if="row.verifiedAt" class="cell-sub">{{ formatDateTime(row.verifiedAt) }}</div>
          <div v-if="row.verificationNote" class="cell-sub note" :title="row.verificationNote">{{ row.verificationNote }}</div>
        </template>
        <template #cell-act="{ row }"><UiPermissionGate permission="tax.manage"><UiButton size="sm" variant="ghost" :icon="ShieldCheck" @click="openVerify(row)">Review</UiButton></UiPermissionGate></template>
      </UiDataTable>
    </UiCard>

    <UiModal :open="!!versionFor" :title="`New ${versionFor?.name} version`" description="The current version ends the day before. Earlier payrolls keep the rates they were calculated with." size="md" @update:open="(v) => !v && (versionFor = null)">
      <div class="ui-stack">
        <div class="form-grid">
          <UiFormField label="Employee rate (%)"><template #default="{ id }"><UiNumberInput :id="id" v-model="version.employeeRate" :decimals="4" suffix="%" /></template></UiFormField>
          <UiFormField label="Employer rate (%)"><template #default="{ id }"><UiNumberInput :id="id" v-model="version.employerRate" :decimals="4" suffix="%" /></template></UiFormField>
          <UiFormField label="Wage floor" hint="Blank = none"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="version.wageFloor" :currency="versionFor?.currency ?? 'KHR'" /></template></UiFormField>
          <UiFormField label="Wage ceiling" hint="Blank = none"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="version.wageCeiling" :currency="versionFor?.currency ?? 'KHR'" /></template></UiFormField>
          <UiFormField label="First contribution period" required hint="Usually the 1st of a month"><template #default="{ id }"><UiDatePicker :id="id" v-model="version.effectiveFrom" /></template></UiFormField>
        </div>
        <UiFormField label="Legal reference" required><template #default="{ id }"><UiTextInput :id="id" v-model="version.legalReference" placeholder="Prakas / notification no." /></template></UiFormField>
        <SourceReferencesEditor v-model="version.sourceReferences" />
        <UiFormField label="Notes"><template #default="{ id }"><UiTextarea :id="id" v-model="version.notes" :rows="2" /></template></UiFormField>
        <UiAlert tone="info">New versions start as pending adviser verification.</UiAlert>
      </div>
      <template #footer><UiButton @click="versionFor = null">Cancel</UiButton><UiButton variant="primary" :disabled="!version.effectiveFrom || !version.legalReference || version.employeeRate === '' || version.employerRate === ''" :loading="addVersion.isPending.value" @click="addVersion.mutate(undefined)">Add version</UiButton></template>
    </UiModal>

    <UiModal :open="!!verifying" title="Record adviser review" :description="verifying ? `${verifying.name}, ${period(verifying)}` : ''" size="sm" @update:open="(v) => !v && (verifying = null)">
      <div class="ui-stack">
        <UiFormField label="Outcome"><template #default="{ id }"><UiSelect :id="id" v-model="verification.status" :options="[{ value: 'verified', label: 'Verified by adviser' }, { value: 'pending_adviser_verification', label: 'Pending verification' }]" /></template></UiFormField>
        <UiFormField label="Review note" required hint="Who reviewed it, against which text, and any correction needed"><template #default="{ id }"><UiTextarea :id="id" v-model="verification.note" :rows="3" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="verifying = null">Cancel</UiButton><UiButton variant="primary" :disabled="!verification.note.trim()" :loading="verify.isPending.value" @click="verify.mutate(undefined)">Save review</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.sources a { color: var(--primary-text); }
.note { max-width: 260px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
</style>
