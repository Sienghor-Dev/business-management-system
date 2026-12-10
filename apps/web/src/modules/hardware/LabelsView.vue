<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useRoute } from 'vue-router';
import { Minus, Plus, Printer, Tag, Trash2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCheckbox, UiEmptyState, UiFormField, UiNumberInput, UiPageHeader, UiSearchInput, UiSelect, formatMoney, useToast } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import type { Product } from '@/app/types';
import { LABEL_SHEETS, labelsHtml, printable, type LabelItem, type LabelLayout } from './labels';
import { createScanCatcher } from './scan-catcher';
import { findByCode } from './find-by-code';
import { usePrinters } from './printers';

/**
 * Product labels (Pro): name, price and a barcode (the product's barcode, or its SKU), printed through the
 * print dialog on a label printer or on A4 sticker sheets. The paper and label size are kept on this device.
 */
const route = useRoute();
const toast = useToast();
const printers = usePrinters();
const size = computed(() => printers.settings.value.label);
const presets = [
  { value: '50x30', label: '50 × 30 mm' }, { value: '40x30', label: '40 × 30 mm' }, { value: '58x40', label: '58 × 40 mm' },
  { value: '38x25', label: '38 × 25 mm' }, { value: '30x20', label: '30 × 20 mm' }, { value: 'custom', label: 'Other size' },
];
const preset = ref(presets.some((p) => p.value === `${size.value.width}x${size.value.height}`) ? `${size.value.width}x${size.value.height}` : 'custom');
watch(preset, (v) => {
  if (v === 'custom') return;
  const [w, h] = v.split('x').map(Number);
  printers.settings.value.label = { width: w!, height: h! };
});
const showPrice = ref(true);
const paper = computed({
  get: () => printers.settings.value.labelSheet ?? 'roll',
  set: (v: string) => (printers.settings.value.labelSheet = v === 'roll' ? null : v),
});
const paperOptions = [{ value: 'roll', label: 'Label printer' }, ...LABEL_SHEETS.map((s) => ({ value: s.id, label: `A4 sheet: ${s.name}` }))];
const sheet = computed(() => LABEL_SHEETS.find((s) => s.id === paper.value) ?? null);
/** Labels already peeled off the first sheet (a sheet used before). */
const skip = ref('0');
const mm = (key: 'width' | 'height') => computed({
  get: () => String(size.value[key]),
  set: (v: string) => {
    const n = Math.round(Number(v));
    if (n >= 15 && n <= 150) printers.settings.value.label = { ...size.value, [key]: n };
  },
});
const widthMm = mm('width');
const heightMm = mm('height');

interface Row { product: Product; copies: string }
const rows = ref<Row[]>([]);
const add = (p: Product, copies = 1) => {
  const r = rows.value.find((x) => x.product.id === p.id);
  if (r) r.copies = String(Number(r.copies || 0) + copies);
  else rows.value.push({ product: p, copies: String(copies) });
};
// From a product's page: /labels?ids=…
const ids = typeof route.query.ids === 'string' ? route.query.ids.split(',').filter(Boolean).slice(0, 50) : [];
for (const id of ids) void api.get<{ data: Product }>(`/products/${id}`).then((r) => add(r.data), () => undefined);

const search = ref('');
const found = useApiQuery(
  computed(() => ['products', 'labels', search.value.trim()]),
  () => api.get<Paged<Product>>('/products', { search: search.value.trim(), pageSize: 8, status: 'active' }).then((r) => r.data),
  { enabled: () => search.value.trim().length > 0, keepPrevious: true },
);
const codeOf = (p: Product) => p.barcode || p.sku;
const total = computed(() => rows.value.reduce((s, r) => s + Math.max(0, Number(r.copies) || 0), 0));
const unprintable = computed(() => rows.value.filter((r) => !printable(codeOf(r.product))).map((r) => r.product.name));

// A scanner adds the product it reads (scan what is on the shelf).
const stopScan = createScanCatcher(window, {
  onScan: async (code) => {
    const p = await findByCode(code).catch(() => null);
    if (p) add(p);
    else toast.warning('No product with this barcode', code);
  },
});
onBeforeUnmount(stopScan);

function print() {
  const items: LabelItem[] = rows.value.map((r) => ({
    name: r.product.name, price: showPrice.value ? formatMoney(r.product.sellingPrice, r.product.currency) : null, code: codeOf(r.product), copies: Math.max(0, Math.floor(Number(r.copies) || 0)),
  }));
  const w = window.open('', 'bms-labels', 'popup,width=480,height=640');
  if (!w) return toast.error('Labels not printed', 'Allow pop-ups for this site, then try again.');
  w.document.open();
  const layout: LabelLayout = sheet.value ? { kind: 'sheet', sheet: sheet.value, skip: Number(skip.value) || 0 } : { kind: 'roll', ...size.value };
  w.document.write(labelsHtml(items, layout, `${total.value} labels`));
  w.document.close();
  w.focus();
  setTimeout(() => w.print(), 300);
}
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Labels" description="Price labels with a barcode for shelves and products, on a label printer or on A4 sticker sheets." />
    <div class="ui-stack">
      <UiCard title="Label">
        <div class="form-grid">
          <UiFormField label="Print on"><template #default="{ id }"><UiSelect :id="id" v-model="paper" :options="paperOptions" /></template></UiFormField>
          <UiFormField v-if="sheet" label="Labels already used" :hint="`On the first sheet (0 to ${sheet.cols * sheet.rows - 1}), counted along the rows`"><template #default="{ id }"><UiNumberInput :id="id" v-model="skip" /></template></UiFormField>
          <UiFormField v-else label="Size"><template #default="{ id }"><UiSelect :id="id" v-model="preset" :options="presets" /></template></UiFormField>
          <template v-if="!sheet && preset === 'custom'">
            <UiFormField label="Width (mm)"><template #default="{ id }"><UiNumberInput :id="id" v-model="widthMm" /></template></UiFormField>
            <UiFormField label="Height (mm)"><template #default="{ id }"><UiNumberInput :id="id" v-model="heightMm" /></template></UiFormField>
          </template>
        </div>
        <UiCheckbox v-model="showPrice" label="Show the price" />
        <p v-if="sheet" class="hint">Put the sticker sheet in an ordinary printer. In the print dialog choose A4, margins none and scale 100% (not "Fit to page"). Print one sheet on plain paper first and hold it against a sticker sheet to check.</p>
        <p v-else class="hint">In the print dialog choose the label printer, set margins to none and scale to 100%.</p>
        <p class="hint">The barcode is the product's barcode, or its SKU when it has none. A product without a barcode can get one: Edit product, then Generate. Scan a product with a barcode scanner to add it here.</p>
      </UiCard>

      <UiCard title="Products">
        <UiSearchInput v-model="search" placeholder="Find a product by name, SKU or barcode" aria-label="Find a product" />
        <ul v-if="search.trim() && found.data.value?.length" class="found">
          <li v-for="p in found.data.value" :key="p.id">
            <span><strong>{{ p.name }}</strong> <span class="muted mono">{{ codeOf(p) }}</span></span>
            <UiButton size="sm" :icon="Plus" @click="add(p); search = ''">Add</UiButton>
          </li>
        </ul>
        <UiEmptyState v-if="!rows.length" :icon="Tag" title="No products yet" description="Find products above and choose how many labels of each." />
        <ul v-else class="rows">
          <li v-for="(r, i) in rows" :key="r.product.id">
            <span class="rows__name"><strong>{{ r.product.name }}</strong><span class="muted"> · {{ formatMoney(r.product.sellingPrice, r.product.currency) }} · <span class="mono">{{ codeOf(r.product) }}</span></span></span>
            <div class="rows__qty">
              <UiButton size="sm" variant="ghost" icon-only :icon="Minus" :label="`Fewer labels of ${r.product.name}`" @click="r.copies = String(Math.max(1, Number(r.copies) - 1))" />
              <UiNumberInput v-model="r.copies" :aria-label="`Labels of ${r.product.name}`" style="width: 72px" />
              <UiButton size="sm" variant="ghost" icon-only :icon="Plus" :label="`More labels of ${r.product.name}`" @click="r.copies = String(Number(r.copies) + 1)" />
              <UiButton size="sm" variant="ghost" icon-only :icon="Trash2" :label="`Remove ${r.product.name}`" @click="rows.splice(i, 1)" />
            </div>
          </li>
        </ul>
        <UiAlert v-if="unprintable.length" tone="warning" class="gap">No barcode for {{ unprintable.join(', ') }}: the code has characters a barcode cannot hold. The label shows the name and price only.</UiAlert>
      </UiCard>
      <div class="bar"><UiButton variant="primary" :icon="Printer" :disabled="!total" @click="print">Print {{ total }} label{{ total === 1 ? '' : 's' }}</UiButton></div>
    </div>
  </div>
</template>
<style scoped>
.hint { font-size: var(--text-sm); color: var(--text-muted); margin: var(--space-3) 0 0; }
.found, .rows { list-style: none; margin: var(--space-3) 0 0; padding: 0; display: flex; flex-direction: column; }
.found li, .rows li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
.rows__name { min-width: 0; }
.rows__qty { display: flex; align-items: center; gap: var(--space-1); }
.bar { display: flex; justify-content: flex-end; }
.gap { margin-top: var(--space-3); }
</style>
