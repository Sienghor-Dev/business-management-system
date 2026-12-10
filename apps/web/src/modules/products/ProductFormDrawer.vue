<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Barcode, ScanBarcode } from 'lucide-vue-next';
import { UiButton, UiCurrencyInput, UiDrawer, UiFormField, UiNumberInput, UiSelect, UiSwitch, UiTextInput, UiTextarea } from '@bms/ui';
import { createProductSchema } from '@bms/contracts';
import { CURRENCIES, secondCurrencyFor } from '@bms/shared';
import { api, firstPerField } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, Product, Unit } from '@/app/types';
import { newStoreBarcode } from '../hardware/ean13';
import { cameraSupported } from '../hardware/camera-scan';
import CameraScanModal from '../hardware/CameraScanModal.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ product?: Product | null }>();
const emit = defineEmits<{ saved: [Product] }>();
const session = useSession();
const editing = computed(() => !!props.product);

const blank = () => ({ name: '', sku: '', barcode: '', description: '', categoryId: null as string | null, unitId: null as string | null, productType: 'stock' as 'stock' | 'service', sellingPrice: '', currency: '', trackInventory: true, forSale: true, minStock: '0', initialStock: '', initialUnitCost: '' });
const form = reactive(blank());
const errors = ref<Record<string, string>>({});
watch(open, (v) => {
  if (!v) return;
  errors.value = {};
  Object.assign(form, blank(), props.product ? { ...props.product, barcode: props.product.barcode ?? '', description: props.product.description ?? '', sellingPrice: String(Number(props.product.sellingPrice)), minStock: String(Number(props.product.minStock)), initialStock: '', initialUnitCost: '' } : {});
});

/** B4: a price can be in the base currency or the business's other cash currency (e.g. dollars in a riel shop). */
const second = computed(() => secondCurrencyFor(session.currency));
const priceCurrency = computed(() => form.currency || session.currency);
const currencyOptions = computed(() => [session.currency, second.value].filter((c): c is string => !!c).map((c) => ({ value: c, label: `${c} — ${CURRENCIES[c]?.name ?? c}` })));

// Inventory costing: the opening stock gets a value, so its sales record what they cost (not shown on Free).
const canCost = computed(() => session.hasFeature('finance.costing', 'write') && session.can('costing.manage'));

const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const units = useApiQuery(['units'], () => api.get<{ data: Unit[] }>('/units').then((r) => r.data));
const categoryOptions = computed(() => {
  const list = categories.data.value ?? [];
  const byParent = (pid: string | null, depth: number): { value: string; label: string }[] =>
    list.filter((c) => c.parentId === pid).flatMap((c) => [{ value: c.id, label: `${'— '.repeat(depth)}${c.name}` }, ...byParent(c.id, depth + 1)]);
  return byParent(null, 0);
});

// Barcode: the one printed on the item (typed, scanned with a scanner or the camera), or a new store code.
const camera = cameraSupported();
const cameraOpen = ref(false);
const generateBarcode = () => (form.barcode = newStoreBarcode());

const save = useApiMutation(
  async () => {
    const body = {
      ...form,
      barcode: form.barcode || null,
      description: form.description || null,
      sellingPrice: form.sellingPrice || '0',
      currency: priceCurrency.value,
      minStock: form.minStock || '0',
      initialStock: !editing.value && form.initialStock ? form.initialStock : undefined,
      initialUnitCost: !editing.value && canCost.value && Number(form.initialStock) > 0 && form.initialUnitCost ? form.initialUnitCost : undefined,
    };
    const parsed = createProductSchema.safeParse(body);
    if (!parsed.success) {
      errors.value = firstPerField(parsed.error.issues.map((i) => [String(i.path[0]), i.message]));
      throw new Error('Please fix the highlighted fields');
    }
    errors.value = {};
    const { initialStock, initialUnitCost, initialStockLocationId: _l, ...rest } = parsed.data;
    const res = editing.value ? await api.patch<{ data: Product }>(`/products/${props.product!.id}`, rest) : await api.post<{ data: Product }>('/products', { ...rest, initialStock, initialUnitCost });
    return res.data;
  },
  {
    success: () => (editing.value ? 'Product updated' : 'Product created'),
    invalidate: [['products'], ['product'], ['dashboard']],
    onSuccess: (p) => {
      open.value = false;
      emit('saved', p);
    },
  },
);
watch(save.error, (e) => {
  const fe = fieldErrors(e);
  if (Object.keys(fe).length) errors.value = fe;
});
</script>
<template>
  <UiDrawer v-model:open="open" :title="editing ? 'Edit product' : 'New product'" :description="editing ? product?.sku : 'Add an item you stock or a service you sell.'" width="520px">
    <form id="product-form" class="ui-stack" novalidate @submit.prevent="save.mutate(undefined)">
      <UiFormField label="Name" :error="errors.name" required><template #default="{ id, invalid }"><UiTextInput :id="id" v-model="form.name" :invalid="invalid" autofocus /></template></UiFormField>
      <div class="form-grid">
        <UiFormField label="SKU" :error="errors.sku" required hint="Your unique item code"><template #default="{ id, invalid }"><UiTextInput :id="id" v-model="form.sku" :invalid="invalid" class="mono" /></template></UiFormField>
        <UiFormField label="Barcode" :error="errors.barcode" :hint="form.barcode ? undefined : 'Scan the item, or generate one to print'">
          <template #default="{ id, invalid }">
            <div class="with-actions">
              <UiTextInput :id="id" v-model="form.barcode" :invalid="invalid" inputmode="numeric" class="mono" @keydown.enter.prevent />
              <UiButton v-if="camera" icon-only :icon="ScanBarcode" label="Scan the barcode with the camera" @click="cameraOpen = true" />
              <UiButton v-if="!form.barcode" icon-only :icon="Barcode" label="Generate a barcode" @click="generateBarcode" />
            </div>
          </template>
        </UiFormField>
      </div>
      <div class="form-grid">
        <UiFormField label="Selling price" :error="errors.sellingPrice" required><template #default="{ id, invalid }"><UiCurrencyInput :id="id" v-model="form.sellingPrice" :currency="priceCurrency" :invalid="invalid" /></template></UiFormField>
        <UiFormField v-if="second" label="Price in" :error="errors.currency" :hint="product?.parentId ? 'Set on the main product' : priceCurrency !== session.currency ? 'Converted at the day\'s rate at the till' : undefined">
          <template #default="{ id }"><UiSelect :id="id" :model-value="priceCurrency" :options="currencyOptions" :disabled="!!product?.parentId" @update:model-value="(v) => (form.currency = String(v))" /></template>
        </UiFormField>
        <UiFormField v-else label="Type"><template #default="{ id }"><UiSelect :id="id" v-model="form.productType" :options="[{ value: 'stock', label: 'Stock item' }, { value: 'service', label: 'Service (no stock)' }]" /></template></UiFormField>
      </div>
      <p v-if="product?.hasVariants && product.currency !== priceCurrency" class="muted">Variant prices are converted to {{ priceCurrency }} at today's rate when you save.</p>
      <div class="form-grid">
        <UiFormField v-if="second" label="Type"><template #default="{ id }"><UiSelect :id="id" v-model="form.productType" :options="[{ value: 'stock', label: 'Stock item' }, { value: 'service', label: 'Service (no stock)' }]" /></template></UiFormField>
        <UiFormField label="Category"><template #default="{ id }"><UiSelect :id="id" v-model="form.categoryId" :options="categoryOptions" placeholder="No category" /></template></UiFormField>
        <UiFormField label="Unit"><template #default="{ id }"><UiSelect :id="id" v-model="form.unitId" :options="(units.data.value ?? []).map((u) => ({ value: u.id, label: `${u.name} (${u.code})` }))" placeholder="None" /></template></UiFormField>
      </div>
      <template v-if="form.productType === 'stock'">
        <UiSwitch v-model="form.trackInventory" label="Track inventory" description="Stock decreases automatically when this item is sold." />
        <div v-if="form.trackInventory" class="form-grid">
          <UiFormField label="Minimum stock" hint="Alert when stock falls to this level" :error="errors.minStock"><template #default="{ id, invalid }"><UiNumberInput :id="id" v-model="form.minStock" :invalid="invalid" /></template></UiFormField>
          <UiFormField v-if="!editing && session.can('stock.receive')" label="Initial stock" hint="Recorded as opening stock" :error="errors.initialStock"><template #default="{ id, invalid }"><UiNumberInput :id="id" v-model="form.initialStock" :invalid="invalid" /></template></UiFormField>
          <UiFormField v-if="!editing && session.can('stock.receive') && canCost && Number(form.initialStock) > 0" label="Cost per unit" hint="What one unit cost you. Without it, sales of this stock record no cost." :error="errors.initialUnitCost"><template #default="{ id, invalid }"><UiCurrencyInput :id="id" v-model="form.initialUnitCost" :currency="session.currency" :invalid="invalid" /></template></UiFormField>
        </div>
      </template>
      <UiSwitch v-model="form.forSale" label="Sold at the till" description="Turn off for ingredients and supplies, such as milk or cups: they keep stock but are not offered for sale." />
      <UiFormField label="Description"><template #default="{ id }"><UiTextarea :id="id" v-model="form.description" :rows="3" /></template></UiFormField>
    </form>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" type="submit" form="product-form" :loading="save.isPending.value">{{ editing ? 'Save changes' : 'Create product' }}</UiButton>
    </template>
  </UiDrawer>
  <CameraScanModal v-model:open="cameraOpen" title="Scan the item's barcode" @scan="(code) => (form.barcode = code)" />
</template>
<style scoped>
.with-actions { display: flex; gap: var(--space-2); }
.with-actions > :first-child { flex: 1; min-width: 0; }
</style>
