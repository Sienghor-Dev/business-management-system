<script setup lang="ts">
import { reactive, ref } from 'vue';
import { ArrowLeftRight, Plus, Trash2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiDataTable, UiDrawer, UiEmptyState, UiFormField, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiTextarea, formatDateTime } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Location, Product } from '@/app/types';
import ProductPicker from '@/components/ProductPicker.vue';

interface Transfer { id: string; transferNo: string; fromLocationId: string; toLocationId: string; note: string | null; createdAt: string }
const session = useSession();
const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));
const transfers = useApiQuery(['stock', 'transfers'], () => api.get<{ data: Transfer[] }>('/stock/transfers').then((r) => r.data));
const name = (id: string) => locations.data.value?.find((l) => l.id === id)?.name ?? '—';
const open = ref(false);
const form = reactive({ fromLocationId: null as string | null, toLocationId: null as string | null, note: '' });
const lines = ref<{ product: Product; quantity: string }[]>([]);
const submit = useApiMutation(() => api.post('/stock/transfers', { ...form, note: form.note || null, lines: lines.value.map((l) => ({ productId: l.product.id, quantity: l.quantity })) }), {
  success: 'Transfer completed',
  invalidate: [['stock'], ['products']],
  onSuccess: () => { open.value = false; lines.value = []; },
});
</script>
<template>
  <div class="page">
    <UiPageHeader title="Stock transfers" description="Move stock between your stores and warehouses at cost.">
      <template #actions><UiPermissionGate permission="stock.transfer"><UiButton variant="primary" :icon="Plus" :disabled="(locations.data.value?.filter((l) => l.active).length ?? 0) < 2" @click="open = true">New transfer</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <UiAlert v-if="(locations.data.value?.length ?? 0) < 2" tone="info" title="You have one location" class="mb">Add another store or warehouse in Settings → Locations to transfer stock. Running more locations may require the Multi-warehouse module.</UiAlert>
    <UiCard flush :padded="false">
      <UiDataTable :columns="[{ key: 'transferNo', label: 'Transfer' }, { key: 'route', label: 'From → To' }, { key: 'createdAt', label: 'Date' }]" :rows="transfers.data.value" :loading="transfers.isLoading.value">
        <template #cell-transferNo="{ row }"><span class="mono cell-title">{{ row.transferNo }}</span><div v-if="row.note" class="cell-sub">{{ row.note }}</div></template>
        <template #cell-route="{ row }">{{ name(row.fromLocationId) }} → {{ name(row.toLocationId) }}</template>
        <template #cell-createdAt="{ row }">{{ formatDateTime(row.createdAt, session.timezone) }}</template>
        <template #empty><UiEmptyState :icon="ArrowLeftRight" title="No transfers yet" /></template>
      </UiDataTable>
    </UiCard>
    <UiDrawer v-model:open="open" title="New transfer" width="560px">
      <div class="ui-stack">
        <div class="form-grid">
          <UiFormField label="From" required><template #default="{ id }"><UiSelect :id="id" v-model="form.fromLocationId" :options="(locations.data.value ?? []).filter((l) => l.active).map((l) => ({ value: l.id, label: l.name }))" placeholder="Select" /></template></UiFormField>
          <UiFormField label="To" required><template #default="{ id }"><UiSelect :id="id" v-model="form.toLocationId" :options="(locations.data.value ?? []).filter((l) => l.active && l.id !== form.fromLocationId).map((l) => ({ value: l.id, label: l.name }))" placeholder="Select" /></template></UiFormField>
        </div>
        <ProductPicker stock-only @select="(p) => !lines.some((l) => l.product.id === p.id) && lines.push({ product: p, quantity: '1' })" />
        <div v-for="(l, i) in lines" :key="l.product.id" class="line">
          <span class="spacer"><span class="cell-title">{{ l.product.name }}</span><span class="cell-sub mono"> {{ l.product.sku }}</span></span>
          <UiNumberInput v-model="l.quantity" stepper :min="0" style="width: 150px" aria-label="Quantity" />
          <UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove" @click="lines.splice(i, 1)" />
        </div>
        <UiFormField label="Note"><template #default="{ id }"><UiTextarea :id="id" v-model="form.note" :rows="2" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton variant="primary" :disabled="!form.fromLocationId || !form.toLocationId || !lines.length" :loading="submit.isPending.value" @click="submit.mutate(undefined)">Transfer</UiButton></template>
    </UiDrawer>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-4); }
.line { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
</style>
