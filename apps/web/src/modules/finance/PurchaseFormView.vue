<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Plus, Trash2 } from 'lucide-vue-next';
import { UiButton, UiCard, UiCurrencyInput, UiDatePicker, UiFormField, UiNumberInput, UiPageHeader, UiSelect, UiSwitch, UiTextInput, UiTextarea, formatMoney } from '@bms/ui';
import { addDays, add, dec, mul, sub } from '@bms/shared';
import { api } from '@/app/api';
import { today, useSuppliers, useTax } from '@/app/finance';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Location, Product } from '@/app/types';
import ProductPicker from '@/components/ProductPicker.vue';
import SupplierDrawer from './SupplierDrawer.vue';

const route = useRoute();
const router = useRouter();
const session = useSession();
const editId = computed(() => route.params.id as string | undefined);
const suppliers = useSuppliers();
const tax = useTax();
const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));
const form = reactive({ supplierId: null as string | null, supplierInvoiceNo: '', purchaseDate: today(session.timezone), dueDate: '' as string | null, currency: session.currency, exchangeRate: '', pricesIncludeTax: false, locationId: null as string | null, notes: '' });
const lines = ref<{ productId: string; name: string; sku: string; quantity: string; unitCost: string; discountAmount: string; taxCodeId: string | null }[]>([]);
const costs = ref<{ description: string; amount: string }[]>([]);
const supplierOpen = ref(false);

onMounted(async () => {
  if (!editId.value) return;
  const p = (await api.get<{ data: { supplierId: string; supplierInvoiceNo: string | null; purchaseDate: string; dueDate: string | null; currency: string; exchangeRate: string; pricesIncludeTax: boolean; locationId: string; notes: string | null; lines: { productId: string; productName: string; sku: string; quantity: string; unitCost: string; discountAmount: string; taxCodeId: string | null }[]; additionalCosts: { description: string; amount: string }[] } }>(`/finance/purchases/${editId.value}`)).data;
  Object.assign(form, { ...p, supplierInvoiceNo: p.supplierInvoiceNo ?? '', notes: p.notes ?? '', exchangeRate: p.currency === session.currency ? '' : p.exchangeRate });
  lines.value = p.lines.map((l) => ({ productId: l.productId, name: l.productName, sku: l.sku, quantity: String(Number(l.quantity)), unitCost: String(Number(l.unitCost)), discountAmount: String(Number(l.discountAmount)), taxCodeId: l.taxCodeId }));
  costs.value = p.additionalCosts.map((c) => ({ description: c.description, amount: String(Number(c.amount)) }));
});
function onSupplier(id: string | null | undefined) {
  id = id ?? null;
  form.supplierId = id;
  const s = suppliers.data.value?.find((x) => x.id === id);
  if (s?.paymentTermsDays) form.dueDate = addDays(form.purchaseDate, s.paymentTermsDays);
}
function addProduct(p: Product) {
  if (lines.value.some((l) => l.productId === p.id)) return;
  lines.value.push({ productId: p.id, name: p.name, sku: p.sku, quantity: '1', unitCost: p.lastPurchaseCost ? String(Number(p.lastPurchaseCost)) : '', discountAmount: '', taxCodeId: null });
}
const rateOf = (id: string | null) => dec(tax.data.value?.codes.find((c) => c.id === id)?.currentRate ?? 0).div(100);
// Live estimate (the server recomputes every amount on save).
const preview = computed(() => {
  let net = dec(0);
  let vat = dec(0);
  for (const l of lines.value) {
    const amount = sub(mul(l.quantity || 0, l.unitCost || 0), l.discountAmount || 0);
    const r = rateOf(l.taxCodeId);
    const n = form.pricesIncludeTax ? amount.div(r.plus(1)) : amount;
    net = net.plus(n);
    vat = vat.plus(form.pricesIncludeTax ? amount.minus(n) : n.times(r));
  }
  const extra = costs.value.reduce((s, c) => add(s, c.amount || 0), dec(0));
  return { net: net.toFixed(2), vat: vat.toFixed(2), extra: extra.toFixed(2), total: net.plus(vat).plus(extra).toFixed(2) };
});
const body = computed(() => ({
  ...form, supplierInvoiceNo: form.supplierInvoiceNo || null, dueDate: form.dueDate || null, notes: form.notes || null,
  exchangeRate: form.currency !== session.currency ? form.exchangeRate || undefined : undefined, locationId: form.locationId ?? undefined,
  lines: lines.value.map((l) => ({ productId: l.productId, quantity: l.quantity, unitCost: l.unitCost || '0', discountAmount: l.discountAmount || '0', taxCodeId: l.taxCodeId })),
  additionalCosts: costs.value.filter((c) => c.description && Number(c.amount) > 0),
}));
const save = useApiMutation(async () => (editId.value ? api.put<{ data: { id: string } }>(`/finance/purchases/${editId.value}`, body.value) : api.post<{ data: { id: string } }>('/finance/purchases', body.value)), {
  success: 'Draft saved', invalidate: [['finance']], onSuccess: (r) => router.push(`/finance/purchases/${r.data.id}`),
});
const errors = computed(() => fieldErrors(save.error.value));
const purchaseCodes = computed(() => (tax.data.value?.codes ?? []).filter((c) => c.active && c.appliesTo !== 'sales').map((c) => ({ value: c.id, label: `${c.code} (${Number(c.currentRate ?? 0)}%)` })));
</script>
<template>
  <div class="page">
    <UiPageHeader :title="editId ? 'Edit purchase' : 'New purchase'" description="Saved as a draft. Nothing touches stock or the books until you post it." :breadcrumbs="[{ label: 'Purchases', to: '/finance/purchases' }, { label: editId ? 'Edit' : 'New' }]" />
    <div class="ui-stack">
      <UiCard>
        <div class="form-grid three">
          <UiFormField label="Supplier" required :error="errors.supplierId">
            <template #default="{ id }"><div class="row"><UiSelect :id="id" :model-value="form.supplierId" :options="suppliers.options.value" placeholder="Choose supplier" @update:model-value="onSupplier" /><UiButton size="sm" variant="ghost" icon-only :icon="Plus" label="New supplier" @click="supplierOpen = true" /></div></template>
          </UiFormField>
          <UiFormField label="Supplier invoice no."><template #default="{ id }"><UiTextInput :id="id" v-model="form.supplierInvoiceNo" /></template></UiFormField>
          <UiFormField v-if="(locations.data.value?.length ?? 0) > 1" label="Receive into"><template #default="{ id }"><UiSelect :id="id" v-model="form.locationId" :options="(locations.data.value ?? []).map((l) => ({ value: l.id, label: l.name }))" placeholder="Default location" /></template></UiFormField>
          <UiFormField label="Bill date" required><template #default="{ id }"><UiDatePicker :id="id" v-model="form.purchaseDate" /></template></UiFormField>
          <UiFormField label="Due date"><template #default="{ id }"><UiDatePicker :id="id" v-model="form.dueDate" /></template></UiFormField>
          <UiFormField label="Currency"><template #default="{ id }"><UiSelect :id="id" v-model="form.currency" :options="['KHR', 'USD'].map((c) => ({ value: c, label: c }))" /></template></UiFormField>
          <UiFormField v-if="form.currency !== session.currency" :label="`1 ${form.currency} = ? ${session.currency}`" hint="Blank = latest stored rate"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.exchangeRate" :decimals="6" /></template></UiFormField>
        </div>
        <UiSwitch v-model="form.pricesIncludeTax" label="Unit costs include VAT" class="mt" />
      </UiCard>
      <UiCard title="Items" flush>
        <div class="pad"><ProductPicker stock-only placeholder="Add a product…" @select="addProduct" /></div>
        <div v-for="(l, i) in lines" :key="l.productId" class="pline">
          <span class="pline__name"><span class="cell-title">{{ l.name }}</span><span class="cell-sub mono">{{ l.sku }}</span></span>
          <UiFormField label="Qty"><template #default="{ id }"><UiNumberInput :id="id" v-model="l.quantity" /></template></UiFormField>
          <UiFormField label="Unit cost"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="l.unitCost" :currency="form.currency" /></template></UiFormField>
          <UiFormField label="Discount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="l.discountAmount" :currency="form.currency" /></template></UiFormField>
          <UiFormField label="VAT"><template #default="{ id }"><UiSelect :id="id" v-model="l.taxCodeId" :options="purchaseCodes" placeholder="None" /></template></UiFormField>
          <UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove" @click="lines.splice(i, 1)" />
        </div>
        <p v-if="!lines.length" class="pad muted">Add the products on this bill.</p>
      </UiCard>
      <UiCard title="Additional costs" description="Freight, duties and handling are spread across items by value and included in their cost.">
        <div v-for="(c, i) in costs" :key="i" class="cline">
          <UiTextInput v-model="c.description" placeholder="Freight" aria-label="Description" />
          <UiCurrencyInput v-model="c.amount" :currency="form.currency" aria-label="Amount" />
          <UiButton variant="ghost" size="sm" icon-only :icon="Trash2" label="Remove" @click="costs.splice(i, 1)" />
        </div>
        <UiButton variant="ghost" :icon="Plus" @click="costs.push({ description: '', amount: '' })">Add cost</UiButton>
      </UiCard>
      <UiCard>
        <div class="sum">
          <UiFormField label="Notes" class="grow"><template #default="{ id }"><UiTextarea :id="id" v-model="form.notes" :rows="3" /></template></UiFormField>
          <dl class="totals">
            <div><dt>Net</dt><dd>{{ formatMoney(preview.net, form.currency) }}</dd></div>
            <div><dt>VAT</dt><dd>{{ formatMoney(preview.vat, form.currency) }}</dd></div>
            <div><dt>Additional costs</dt><dd>{{ formatMoney(preview.extra, form.currency) }}</dd></div>
            <div class="grand"><dt>Total (estimate)</dt><dd>{{ formatMoney(preview.total, form.currency) }}</dd></div>
          </dl>
        </div>
      </UiCard>
      <div class="actions"><UiButton @click="router.back()">Cancel</UiButton><UiButton variant="primary" :disabled="!form.supplierId || !lines.length" :loading="save.isPending.value" @click="save.mutate(undefined)">Save draft</UiButton></div>
    </div>
    <SupplierDrawer v-model:open="supplierOpen" @saved="(s) => (form.supplierId = s.id)" />
  </div>
</template>
<style scoped>
.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.row { display: flex; gap: var(--space-2); align-items: center; }
.mt { margin-top: var(--space-4); }
.pad { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.pline { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 0.8fr) minmax(0, 1.1fr) minmax(0, 1fr) minmax(0, 1.1fr) auto; gap: var(--space-2); align-items: end; padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.pline__name { display: flex; flex-direction: column; align-self: center; min-width: 0; }
.cline { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) auto; gap: var(--space-2); margin-bottom: var(--space-2); }
.sum { display: flex; gap: var(--space-6); align-items: flex-start; }
.grow { flex: 1; }
.totals { margin: 0; min-width: 280px; display: flex; flex-direction: column; gap: 6px; }
.totals div { display: flex; justify-content: space-between; }
.totals dt { color: var(--text-muted); }
.totals dd { margin: 0; font-variant-numeric: tabular-nums; }
.totals .grand { padding-top: var(--space-2); border-top: 1px solid var(--border); font-weight: var(--weight-bold); font-size: var(--text-md); }
.actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
@media (max-width: 900px) { .three { grid-template-columns: minmax(0, 1fr); } .pline { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } .sum { flex-direction: column; } }
</style>
