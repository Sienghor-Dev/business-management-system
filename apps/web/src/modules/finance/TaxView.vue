<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { Plus } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiDataTable, UiDatePicker, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, formatDate, formatMoney, formatPercent } from '@bms/ui';
import { api } from '@/app/api';
import { useTax, type TaxCode } from '@/app/finance';
import { useApiMutation } from '@/app/query';
import { useSession } from '@/app/session';

const session = useSession();
const tax = useTax();
const tab = ref('vat');
const canManage = session.can('tax.manage');
const profile = reactive({ taxpayerClass: 'small', vatRegistered: false, vatNumber: '', pricesIncludeTax: false, defaultSalesTaxCodeId: null as string | null, defaultPurchaseTaxCodeId: null as string | null });
watch(() => tax.data.value?.profile, (p) => p && Object.assign(profile, { ...p, vatNumber: (p.vatNumber as string) ?? '' }), { immediate: true });
const saveProfile = useApiMutation(() => api.put('/finance/tax/profile', { ...profile, vatNumber: profile.vatNumber || null }), { success: 'Tax profile saved', invalidate: [['finance', 'tax']], onSuccess: () => session.loadContext() });

const rateFor = ref<TaxCode | null>(null);
const rate = reactive({ rate: '', effectiveFrom: '', legalReference: '' });
const addRate = useApiMutation(() => api.post(`/finance/tax/codes/${rateFor.value!.id}/rates`, { ...rate, legalReference: rate.legalReference || null }), { success: 'Rate change scheduled', invalidate: [['finance', 'tax']], onSuccess: () => (rateFor.value = null) });
const codeOpen = ref(false);
const code = reactive({ code: '', name: '', treatment: 'standard', appliesTo: 'both', inputRecoverable: true, rate: '0', effectiveFrom: '', legalReference: '' });
const saveCode = useApiMutation(() => api.post('/finance/tax/codes', { ...code, active: true, effectiveFrom: code.effectiveFrom || undefined, legalReference: code.legalReference || null }), { success: 'Tax code created', invalidate: [['finance', 'tax']], onSuccess: () => (codeOpen.value = false) });
const vatCodeOptions = () => (tax.data.value?.codes ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: `${c.code} — ${c.name}` }));
</script>
<template>
  <div class="page">
    <UiPageHeader title="Tax" description="Versioned tax configuration with legal references. Starting values for Cambodia — confirm them with your tax adviser." />
    <UiAlert tone="info" class="mb">This system calculates and reports taxes from your configuration. It does not file returns with the General Department of Taxation and is not certified for e-filing.</UiAlert>
    <UiTabs v-model="tab" :tabs="[{ key: 'vat', label: 'VAT & profile' }, { key: 'wht', label: 'Withholding' }, { key: 'salary', label: 'Salary tax & NSSF' }]" class="mb" />
    <div v-if="tab === 'vat'" class="split">
      <UiCard title="VAT codes" flush>
        <template #actions><UiPermissionGate permission="tax.manage"><UiButton size="sm" :icon="Plus" @click="codeOpen = true">New code</UiButton></UiPermissionGate></template>
        <UiDataTable :columns="[{ key: 'code', label: 'Code' }, { key: 'treatment', label: 'Treatment', hideBelow: 'sm' }, { key: 'currentRate', label: 'Rate', align: 'right' }, { key: 'history', label: 'History', hideBelow: 'md' }, { key: 'act', label: '' }]" :rows="tax.data.value?.codes" :loading="tax.isLoading.value" dense>
          <template #cell-code="{ row }"><span class="mono cell-title">{{ row.code }}</span><div class="cell-sub">{{ row.name }}</div></template>
          <template #cell-treatment="{ row }"><UiStatusBadge :tone="row.treatment === 'standard' ? 'primary' : 'neutral'" :label="row.treatment.replace('_', ' ')" :dot="false" /></template>
          <template #cell-currentRate="{ row }">{{ formatPercent(row.currentRate ?? 0, 2) }}</template>
          <template #cell-history="{ row }"><span v-for="h in row.history.slice(0, 2)" :key="h.id" class="cell-sub">{{ formatPercent(h.rate) }} from {{ formatDate(h.effectiveFrom) }}{{ h.effectiveTo ? ` to ${formatDate(h.effectiveTo)}` : '' }}<br /></span></template>
          <template #cell-act="{ row }"><UiPermissionGate permission="tax.manage"><UiButton size="sm" variant="ghost" @click="Object.assign(rate, { rate: String(Number(row.currentRate ?? 0)), effectiveFrom: '', legalReference: '' }); rateFor = row">Change rate</UiButton></UiPermissionGate></template>
        </UiDataTable>
      </UiCard>
      <UiCard title="Business tax profile">
        <form class="ui-stack" @submit.prevent="saveProfile.mutate(undefined)">
          <UiFormField label="Taxpayer class"><template #default="{ id }"><UiSelect :id="id" v-model="profile.taxpayerClass" :disabled="!canManage" :options="[{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }, { value: 'unregistered', label: 'Not registered' }]" /></template></UiFormField>
          <UiSwitch v-model="profile.vatRegistered" :disabled="!canManage" label="VAT registered" description="Only VAT-registered businesses charge VAT at the POS." />
          <template v-if="profile.vatRegistered">
            <UiFormField label="VATTIN" required><template #default="{ id }"><UiTextInput :id="id" v-model="profile.vatNumber" :disabled="!canManage" /></template></UiFormField>
            <UiSwitch v-model="profile.pricesIncludeTax" :disabled="!canManage" label="Selling prices include VAT" />
            <UiFormField label="Default VAT on sales"><template #default="{ id }"><UiSelect :id="id" v-model="profile.defaultSalesTaxCodeId" :options="vatCodeOptions()" :disabled="!canManage" /></template></UiFormField>
            <UiFormField label="Default VAT on purchases"><template #default="{ id }"><UiSelect :id="id" v-model="profile.defaultPurchaseTaxCodeId" :options="vatCodeOptions()" :disabled="!canManage" /></template></UiFormField>
          </template>
          <UiButton v-if="canManage" type="submit" variant="primary" :loading="saveProfile.isPending.value">Save profile</UiButton>
        </form>
      </UiCard>
    </div>
    <UiCard v-else-if="tab === 'wht'" title="Withholding tax rules" flush>
      <UiDataTable :columns="[{ key: 'name', label: 'Rule' }, { key: 'payeeResidency', label: 'Payee' }, { key: 'rate', label: 'Rate', align: 'right' }, { key: 'legalReference', label: 'Reference', hideBelow: 'md' }]" :rows="tax.data.value?.withholding" dense>
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span><div class="cell-sub mono">{{ row.code }}</div></template>
        <template #cell-payeeResidency="{ row }"><span class="muted">{{ row.payeeResidency.replace('_', '-') }}</span></template>
        <template #cell-rate="{ row }">{{ formatPercent(row.rate) }}</template>
        <template #cell-legalReference="{ row }"><span class="cell-sub">{{ row.legalReference }}</span></template>
      </UiDataTable>
    </UiCard>
    <div v-else class="ui-stack">
      <UiCard v-for="s in tax.data.value?.salarySchemes" :key="s.id" :title="s.name" :description="`Effective ${formatDate(s.effectiveFrom)} · ${s.legalReference ?? ''}`">
        <div v-if="s.method === 'progressive'" class="brackets">
          <div v-for="(b, i) in s.brackets" :key="i" class="bracket"><span class="tabular">{{ formatMoney(b.lowerBound, 'KHR') }} – {{ b.upperBound ? formatMoney(b.upperBound, 'KHR') : 'above' }}</span><strong>{{ formatPercent(b.rate, 0) }}</strong></div>
        </div>
        <p v-else><strong>{{ formatPercent(s.flatRate ?? 0, 0) }}</strong> flat</p>
        <p v-if="Number(s.dependentAllowance)" class="muted">Dependent allowance: {{ formatMoney(s.dependentAllowance, 'KHR') }} per qualifying dependent per month.</p>
        <p v-if="s.notes" class="cell-sub">{{ s.notes }}</p>
      </UiCard>
      <UiCard title="Social security (NSSF)" flush>
        <UiDataTable :columns="[{ key: 'name', label: 'Scheme' }, { key: 'employeeRate', label: 'Employee', align: 'right' }, { key: 'employerRate', label: 'Employer', align: 'right' }, { key: 'wage', label: 'Wage floor / ceiling', align: 'right', hideBelow: 'sm' }]" :rows="tax.data.value?.contributions" dense>
          <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span><div class="cell-sub">From {{ formatDate(row.effectiveFrom) }} · {{ row.legalReference }}</div></template>
          <template #cell-employeeRate="{ row }">{{ formatPercent(row.employeeRate) }}</template>
          <template #cell-employerRate="{ row }">{{ formatPercent(row.employerRate) }}</template>
          <template #cell-wage="{ row }">{{ row.wageFloor ? formatMoney(row.wageFloor, 'KHR') : '—' }} / {{ row.wageCeiling ? formatMoney(row.wageCeiling, 'KHR') : '—' }}</template>
        </UiDataTable>
      </UiCard>
    </div>
    <UiModal :open="!!rateFor" :title="`Change ${rateFor?.code} rate`" description="Rates are effective-dated; the previous rate is kept for history." size="sm" @update:open="(v) => !v && (rateFor = null)">
      <div class="ui-stack">
        <UiFormField label="New rate (%)"><template #default="{ id }"><UiNumberInput :id="id" v-model="rate.rate" :decimals="4" suffix="%" /></template></UiFormField>
        <UiFormField label="Effective from" required><template #default="{ id }"><UiDatePicker :id="id" v-model="rate.effectiveFrom" /></template></UiFormField>
        <UiFormField label="Legal reference"><template #default="{ id }"><UiTextInput :id="id" v-model="rate.legalReference" placeholder="Prakas / sub-decree no." /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="rateFor = null">Cancel</UiButton><UiButton variant="primary" :disabled="!rate.effectiveFrom || rate.rate === ''" :loading="addRate.isPending.value" @click="addRate.mutate(undefined)">Save rate</UiButton></template>
    </UiModal>
    <UiModal v-model:open="codeOpen" title="New tax code" size="sm">
      <div class="ui-stack">
        <div class="form-grid"><UiFormField label="Code"><template #default="{ id }"><UiTextInput :id="id" v-model="code.code" class="mono" /></template></UiFormField><UiFormField label="Rate (%)"><template #default="{ id }"><UiNumberInput :id="id" v-model="code.rate" :decimals="4" /></template></UiFormField></div>
        <UiFormField label="Name"><template #default="{ id }"><UiTextInput :id="id" v-model="code.name" /></template></UiFormField>
        <UiFormField label="Treatment"><template #default="{ id }"><UiSelect :id="id" v-model="code.treatment" :options="[{ value: 'standard', label: 'Standard' }, { value: 'zero_rated', label: 'Zero-rated' }, { value: 'exempt', label: 'Exempt' }, { value: 'out_of_scope', label: 'Out of scope' }]" /></template></UiFormField>
        <UiSwitch v-model="code.inputRecoverable" label="Input VAT recoverable" />
      </div>
      <template #footer><UiButton @click="codeOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!code.code || !code.name" :loading="saveCode.isPending.value" @click="saveCode.mutate(undefined)">Create</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.brackets { display: flex; flex-direction: column; gap: 6px; max-width: 520px; }
.bracket { display: flex; justify-content: space-between; padding: 8px 12px; border-radius: var(--radius-md); background: var(--surface-sunken); }
</style>
