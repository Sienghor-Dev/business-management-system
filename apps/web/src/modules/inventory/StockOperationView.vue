<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Trash2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiFormField, UiNumberInput, UiPageHeader, UiSelect, UiTextInput, formatQuantity } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Location, Product, ProductDetail } from '@/app/types';
import ProductPicker from '@/components/ProductPicker.vue';
import { OPERATION_TYPES } from './labels';

const route = useRoute();
const router = useRouter();
const session = useSession();
const types = computed(() => OPERATION_TYPES.filter((t) => session.can(t.permission)));
const form = reactive({ type: (route.query.type as string) ?? types.value[0]?.value ?? 'receipt', locationId: null as string | null, reason: '', reference: '' });
const lines = ref<{ product: Product; quantity: string; unitCost: string; direction: 1 | -1 }[]>([]);
const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));
const withCost = computed(() => ['receipt', 'opening'].includes(form.type) && session.hasFeature('finance.costing', 'write') && session.can('costing.manage'));
const typeInfo = computed(() => OPERATION_TYPES.find((t) => t.value === form.type));

function add(p: Product) {
  const existing = lines.value.find((l) => l.product.id === p.id);
  if (existing) existing.quantity = String(Number(existing.quantity || 0) + 1);
  else lines.value.push({ product: p, quantity: '1', unitCost: '', direction: 1 });
}
onMounted(async () => {
  const pid = route.query.productId as string | undefined;
  if (!pid) return;
  const d = (await api.get<{ data: ProductDetail }>(`/products/${pid}`)).data;
  add({ ...d, onHand: String(d.balances.reduce((s, b) => s + Number(b.quantity), 0)) });
});

const submit = useApiMutation(
  () =>
    api.post<{ data: { operationNo: string } }>('/stock/operations', {
      type: form.type,
      locationId: form.locationId ?? undefined,
      reason: form.reason || typeInfo.value?.label,
      reference: form.reference || null,
      lines: lines.value.map((l) => ({
        productId: l.product.id,
        quantity: form.type === 'adjustment' && l.direction === -1 ? `-${l.quantity}` : l.quantity,
        unitCost: withCost.value && l.unitCost ? l.unitCost : undefined,
      })),
    }),
  { success: (r) => `${r.data.operationNo} recorded`, invalidate: [['products'], ['stock'], ['product'], ['dashboard']], onSuccess: () => router.push('/inventory?tab=movements') },
);
const valid = computed(() => lines.value.length > 0 && lines.value.every((l) => Number(l.quantity) > 0) && (form.reason.trim() || form.type !== 'adjustment'));
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Record stock" description="Every change is kept in the stock ledger with a reason and your name." :breadcrumbs="[{ label: 'Inventory', to: '/inventory' }, { label: 'Record stock' }]" />
    <div class="ui-stack">
      <UiCard>
        <div class="types">
          <button v-for="t in types" :key="t.value" type="button" class="type" :class="{ active: form.type === t.value }" @click="form.type = t.value">
            <strong>{{ t.label }}</strong><span>{{ t.description }}</span>
          </button>
        </div>
        <div class="form-grid top">
          <UiFormField label="Reason" :required="form.type === 'adjustment'" :hint="form.type === 'adjustment' ? 'Required for adjustments' : undefined">
            <template #default="{ id }"><UiTextInput :id="id" v-model="form.reason" :placeholder="typeInfo?.description" /></template>
          </UiFormField>
          <UiFormField label="Reference" hint="Delivery note, document no."><template #default="{ id }"><UiTextInput :id="id" v-model="form.reference" /></template></UiFormField>
          <UiFormField v-if="(locations.data.value?.length ?? 0) > 1" label="Location"><template #default="{ id }"><UiSelect :id="id" v-model="form.locationId" :options="(locations.data.value ?? []).filter((l) => l.active).map((l) => ({ value: l.id, label: l.name }))" placeholder="Default location" /></template></UiFormField>
        </div>
      </UiCard>
      <UiCard title="Items" flush>
        <div class="picker-row"><ProductPicker stock-only autofocus @select="add" /></div>
        <UiDataTable
          :columns="[{ key: 'product', label: 'Product' }, { key: 'onHand', label: 'On hand', align: 'right', hideBelow: 'sm' }, ...(form.type === 'adjustment' ? [{ key: 'direction', label: 'Direction', width: '150px' }] : []), { key: 'quantity', label: 'Quantity', width: '150px' }, ...(withCost ? [{ key: 'unitCost', label: 'Unit cost', width: '170px' }] : []), { key: 'remove', label: '', width: '52px' }]"
          :rows="lines"
          :row-key="(l) => l.product.id"
          empty-title="Add products above"
          empty-description="Search by name or SKU, or scan a barcode."
        >
          <template #cell-product="{ row }"><div class="cell-title">{{ row.product.name }}</div><div class="cell-sub mono">{{ row.product.sku }}</div></template>
          <template #cell-onHand="{ row }"><span class="muted">{{ formatQuantity(row.product.onHand) }}</span></template>
          <template #cell-direction="{ row }"><UiSelect v-model="row.direction" :options="[{ value: 1, label: 'Increase (+)' }, { value: -1, label: 'Decrease (−)' }]" aria-label="Direction" /></template>
          <template #cell-quantity="{ row }"><UiNumberInput v-model="row.quantity" stepper :min="0" aria-label="Quantity" /></template>
          <template #cell-unitCost="{ row }"><UiCurrencyInput v-model="row.unitCost" :currency="session.currency" aria-label="Unit cost" /></template>
          <template #cell-remove="{ row }"><UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove" @click="lines = lines.filter((l) => l !== row)" /></template>
        </UiDataTable>
      </UiCard>
      <UiAlert v-if="form.type === 'receipt' && session.hasFeature('finance.purchasing', 'write')" tone="info">Buying from a supplier? Record a <RouterLink to="/finance/purchases/new">purchase</RouterLink> instead so costs and payables are booked.</UiAlert>
      <div class="actions">
        <UiButton @click="router.back()">Cancel</UiButton>
        <UiButton variant="primary" :disabled="!valid" :loading="submit.isPending.value" @click="submit.mutate(undefined)">Record {{ typeInfo?.label.toLowerCase() }}</UiButton>
      </div>
    </div>
  </div>
</template>
<style scoped>
.types { display: grid; grid-template-columns: repeat(auto-fill, minmax(180px, 1fr)); gap: var(--space-2); }
.type { display: flex; flex-direction: column; gap: 2px; text-align: left; padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface); cursor: pointer; transition: all var(--duration-fast); }
.type span { color: var(--text-muted); font-size: var(--text-xs); }
.type:hover { border-color: var(--border-strong); }
.type.active { border-color: var(--primary); background: var(--primary-soft); box-shadow: 0 0 0 3px var(--focus-ring); }
.top { margin-top: var(--space-5); }
.picker-row { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
</style>
