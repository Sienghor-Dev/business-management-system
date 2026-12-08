<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Pencil, Plus } from 'lucide-vue-next';
import { LIMIT_KEYS } from '@bms/contracts';
import { UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiDataTable, UiDrawer, UiFormField, UiNumberInput, UiPageHeader, UiSelect, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, UiTextarea, formatMoney } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';

interface Plan { id: string; code: string; name: string; description: string | null; isDefault: boolean; isPublic: boolean; isAddon: boolean; trialDays: number; graceDays: number; status: 'active' | 'archived'; sortOrder: number; features: { code: string; moduleCode: string }[]; limits: Record<string, number | null>; prices: { currency: string; amount: string; interval: 'month' | 'year'; intervalCount: number }[] }
interface Mod { id: string; code: string; name: string; description: string | null; status: string; isCore: boolean; sortOrder: number; features: { code: string; name: string }[] }
const tab = ref('plans');
const plans = useApiQuery(['platform', 'plans'], () => api.get<{ data: Plan[] }>('/platform/plans').then((r) => r.data));
const modules = useApiQuery(['platform', 'modules'], () => api.get<{ data: Mod[] }>('/platform/modules').then((r) => r.data));
const open = ref(false);
const editingCode = ref<string | null>(null);
const blank = () => ({ code: '', name: '', description: '', isDefault: false, isPublic: true, isAddon: true, trialDays: '0', graceDays: '7', status: 'active' as 'active' | 'archived', sortOrder: '0', features: [] as string[], limits: {} as Record<string, string>, unlimited: {} as Record<string, boolean>, monthly: '', yearly: '', currency: 'USD', rielMonthly: '', rielYearly: '' });
const form = reactive(blank());
function edit(p?: Plan) {
  editingCode.value = p?.code ?? null;
  Object.assign(form, blank(), p ? {
    ...p, description: p.description ?? '', trialDays: String(p.trialDays), graceDays: String(p.graceDays), sortOrder: String(p.sortOrder), features: p.features.map((f) => f.code),
    limits: Object.fromEntries(Object.entries(p.limits).map(([k, v]) => [k, v === null ? '' : String(v)])), unlimited: Object.fromEntries(Object.entries(p.limits).map(([k, v]) => [k, v === null])),
    ...pricesForm(p),
  } : {});
  open.value = true;
}
/** The main price (dollars unless the plan is priced only in riel) and, beside dollars, a riel price. */
function pricesForm(p: Plan) {
  const currency = p.prices.find((x) => x.currency !== 'KHR')?.currency ?? p.prices[0]?.currency ?? 'USD';
  const at = (interval: string, c: string) => p.prices.find((x) => x.interval === interval && x.currency === c)?.amount ?? '';
  const riel = currency === 'KHR' ? '' : 'KHR';
  return { currency, monthly: at('month', currency), yearly: at('year', currency), rielMonthly: riel && at('month', riel), rielYearly: riel && at('year', riel) };
}
const priceRows = (currency: string, monthly: string, yearly: string) => [
  ...(monthly ? [{ currency, amount: monthly, interval: 'month', intervalCount: 1 }] : []),
  ...(yearly ? [{ currency, amount: yearly, interval: 'year', intervalCount: 1 }] : []),
];
const body = computed(() => ({
  code: form.code, name: form.name, description: form.description || null, isDefault: form.isDefault, isPublic: form.isPublic, isAddon: form.isAddon,
  trialDays: Number(form.trialDays) || 0, graceDays: Number(form.graceDays) || 0, status: form.status, sortOrder: Number(form.sortOrder) || 0, features: form.features,
  limits: Object.fromEntries(Object.keys(LIMIT_KEYS).filter((k) => form.unlimited[k] || form.limits[k]).map((k) => [k, form.unlimited[k] ? null : Number(form.limits[k])])),
  prices: [...priceRows(form.currency, form.monthly, form.yearly), ...(form.currency === 'KHR' ? [] : priceRows('KHR', form.rielMonthly, form.rielYearly))],
}));
const save = useApiMutation(() => (editingCode.value ? api.put(`/platform/plans/${editingCode.value}`, body.value) : api.post('/platform/plans', body.value)), { success: 'Plan saved', invalidate: [['platform']], onSuccess: () => (open.value = false) });
const toggleFeature = (code: string, on: boolean) => (form.features = on ? [...new Set([...form.features, code])] : form.features.filter((c) => c !== code));
const saveModule = useApiMutation(({ code, status }: { code: string; status: string }) => api.patch(`/platform/modules/${code}`, { status }), { success: 'Module updated', invalidate: [['platform']] });
</script>
<template>
  <div class="page">
    <UiPageHeader title="Plans & modules" description="Packages, prices, entitlements and limits are data — changing them never requires a deploy.">
      <template #actions><UiButton v-if="tab === 'plans'" variant="primary" :icon="Plus" @click="edit()">New plan</UiButton></template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[{ key: 'plans', label: 'Plans' }, { key: 'modules', label: 'Modules' }]" class="mb" />
    <UiCard v-if="tab === 'plans'" flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Plan' }, { key: 'features', label: 'Features', align: 'right' }, { key: 'prices', label: 'Price' }, { key: 'flags', label: '' }, { key: 'edit', label: '', width: '60px' }]" :rows="plans.data.value" :loading="plans.isLoading.value" clickable @row-click="edit">
        <template #cell-name="{ row }"><div class="cell-title">{{ row.name }}</div><div class="cell-sub mono">{{ row.code }}</div></template>
        <template #cell-features="{ row }">{{ row.features.length }}</template>
        <template #cell-prices="{ row }"><span v-if="!row.prices.length" class="muted">Free</span><span v-for="p in row.prices" :key="`${p.currency}-${p.interval}`" class="price">{{ formatMoney(p.amount, p.currency) }}/{{ p.interval }}</span></template>
        <template #cell-flags="{ row }"><UiStatusBadge v-if="row.isDefault" status="active" label="Default" /> <UiStatusBadge v-if="row.isAddon" tone="info" label="Add-on" /> <UiStatusBadge v-if="!row.isPublic" status="draft" label="Hidden" /> <UiStatusBadge v-if="row.status === 'archived'" status="cancelled" label="Archived" /></template>
        <template #cell-edit><Pencil class="subtle icon" /></template>
      </UiDataTable>
    </UiCard>
    <div v-else class="mods">
      <div v-for="m in modules.data.value" :key="m.id" class="ui-card mod">
        <div class="mod__head"><div><h3>{{ m.name }}</h3><p class="muted">{{ m.description }}</p></div>
          <UiSelect v-if="!m.isCore" :model-value="m.status" :options="[{ value: 'available', label: 'Available' }, { value: 'coming_soon', label: 'Coming soon' }, { value: 'retired', label: 'Retired' }]" aria-label="Status" @update:model-value="(s) => saveModule.mutate({ code: m.code, status: String(s) })" />
          <UiStatusBadge v-else status="active" label="Core" />
        </div>
        <ul class="mod__features"><li v-for="f in m.features" :key="f.code"><span class="mono">{{ f.code }}</span> {{ f.name }}</li><li v-if="!m.features.length" class="muted">No features implemented yet</li></ul>
      </div>
    </div>
    <UiDrawer v-model:open="open" :title="editingCode ? `Edit ${form.name}` : 'New plan'" width="640px">
      <div class="ui-stack">
        <div class="form-grid">
          <UiFormField label="Code" required hint="lowercase, used in URLs and API"><template #default="{ id }"><UiTextInput :id="id" v-model="form.code" class="mono" /></template></UiFormField>
          <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" /></template></UiFormField>
          <UiFormField label="Description" class="span-2"><template #default="{ id }"><UiTextarea :id="id" v-model="form.description" :rows="2" /></template></UiFormField>
          <UiFormField label="Trial days"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.trialDays" :decimals="0" /></template></UiFormField>
          <UiFormField label="Grace days after lapse"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.graceDays" :decimals="0" /></template></UiFormField>
          <UiFormField label="Monthly price"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.monthly" :currency="form.currency" /></template></UiFormField>
          <UiFormField label="Yearly price"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.yearly" :currency="form.currency" /></template></UiFormField>
          <template v-if="form.currency !== 'KHR'">
            <UiFormField label="Monthly price in riel" hint="A price of its own, paid by KHQR; it does not follow the rate"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.rielMonthly" currency="KHR" /></template></UiFormField>
            <UiFormField label="Yearly price in riel"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.rielYearly" currency="KHR" /></template></UiFormField>
          </template>
        </div>
        <div class="flags">
          <UiSwitch v-model="form.isDefault" label="Default plan for new businesses" />
          <UiSwitch v-model="form.isAddon" label="Add-on (purchased on top of a base plan)" />
          <UiSwitch v-model="form.isPublic" label="Visible in the marketplace" />
          <UiSwitch :model-value="form.status === 'active'" label="Active" @update:model-value="(v) => (form.status = v ? 'active' : 'archived')" />
        </div>
        <h4>Usage limits</h4>
        <div v-for="(label, key) in LIMIT_KEYS" :key="key" class="limit">
          <span class="spacer">{{ label }}</span>
          <UiCheckbox v-model="form.unlimited[key]" label="Unlimited" />
          <UiNumberInput v-model="form.limits[key]" :decimals="0" :disabled="form.unlimited[key]" style="width: 120px" :aria-label="label" />
        </div>
        <h4>Features</h4>
        <div v-for="m in (modules.data.value ?? []).filter((x) => x.features.length)" :key="m.id" class="feat-group">
          <strong>{{ m.name }}</strong>
          <div class="feat-grid"><UiCheckbox v-for="f in m.features" :key="f.code" :model-value="form.features.includes(f.code)" :label="f.name" :description="f.code" @update:model-value="(on) => toggleFeature(f.code, on)" /></div>
        </div>
      </div>
      <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton variant="primary" :loading="save.isPending.value" :disabled="!form.code || !form.name" @click="save.mutate(undefined)">Save plan</UiButton></template>
    </UiDrawer>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.price { margin-right: 10px; }
.icon { width: 16px; height: 16px; }
.mods { display: grid; grid-template-columns: repeat(auto-fill, minmax(340px, 1fr)); gap: var(--density-gap); }
.mod { padding: var(--space-5); }
.mod__head { display: flex; justify-content: space-between; gap: var(--space-3); align-items: flex-start; }
.mod__head :deep(.ui-control) { width: 150px; height: var(--control-h-sm); }
.mod__features { margin: var(--space-3) 0 0; padding: 0; list-style: none; font-size: var(--text-sm); display: flex; flex-direction: column; gap: 4px; }
.flags { display: flex; flex-direction: column; gap: var(--space-3); padding: var(--space-4); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.limit { display: flex; align-items: center; gap: var(--space-3); }
.feat-group { padding: var(--space-3) var(--space-4); border: 1px solid var(--border); border-radius: var(--radius-lg); }
.feat-grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-3); margin-top: var(--space-3); }
</style>
