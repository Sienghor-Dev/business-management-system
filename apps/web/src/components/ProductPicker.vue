<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Search } from 'lucide-vue-next';
import { formatMoney, formatQuantity, isTouch } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import type { Product } from '@/app/types';

/** Search-as-you-type product combobox. Enter on an exact barcode/SKU match adds it immediately (scanner friendly). */
const props = withDefaults(defineProps<{ placeholder?: string; stockOnly?: boolean; autofocus?: boolean; /** Include inactive products (history filters). */ anyStatus?: boolean }>(), { placeholder: 'Search or scan a product…' });
const emit = defineEmits<{ select: [Product] }>();
const text = ref('');
const debounced = ref('');
const open = ref(false);
const active = ref(0);
const input = ref<HTMLInputElement | null>(null);
let t: ReturnType<typeof setTimeout>;
watch(text, (v) => {
  clearTimeout(t);
  t = setTimeout(() => (debounced.value = v.trim()), 150);
  open.value = !!v.trim();
  active.value = 0;
});
const results = useApiQuery(computed(() => ['products', 'picker', debounced.value, !!props.anyStatus]), () => api.get<Paged<Product>>('/products', { search: debounced.value, pageSize: 8, includeVariantParents: false, status: props.anyStatus ? 'all' : 'active' }), { enabled: () => debounced.value.length > 0, keepPrevious: true });
const items = computed(() => (results.data.value?.data ?? []).filter((p) => !props.stockOnly || (p.productType === 'stock' && p.trackInventory)));
function choose(p: Product | undefined) {
  if (!p) return;
  emit('select', p);
  text.value = '';
  open.value = false;
  input.value?.focus();
}
async function onEnter() {
  const q = text.value.trim();
  if (!q) return;
  const exact = items.value.find((p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase());
  if (exact) return choose(exact);
  if (items.value[active.value] && debounced.value === q) return choose(items.value[active.value]);
  // Scanner input can arrive faster than the debounce — look it up directly.
  const r = await api.get<Paged<Product>>('/products', { search: q, pageSize: 5, includeVariantParents: false, status: props.anyStatus ? 'all' : 'active' });
  choose(r.data.find((p) => p.barcode === q || p.sku.toLowerCase() === q.toLowerCase()) ?? (r.data.length === 1 ? r.data[0] : undefined));
}
function onFocusOut(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) open.value = false;
}
defineExpose({ focus: () => input.value?.focus() });
</script>
<template>
  <div class="picker" @focusout="onFocusOut">
    <div class="ui-control picker__box">
      <Search class="picker__icon" />
      <input
        ref="input"
        v-model="text"
        :placeholder="placeholder"
        :autofocus="autofocus && !isTouch()"
        role="combobox"
        aria-autocomplete="list"
        :aria-expanded="open"
        class="picker__input"
        @keydown.down.prevent="active = Math.min(active + 1, items.length - 1)"
        @keydown.up.prevent="active = Math.max(active - 1, 0)"
        @keydown.enter.prevent="onEnter"
        @keydown.esc="open = false"
        @focus="open = !!text.trim()"
      />
    </div>
    <ul v-if="open" class="picker__list" role="listbox">
      <li v-if="!items.length" class="picker__empty">{{ results.isFetching.value ? 'Searching…' : 'No matching products' }}</li>
      <li v-for="(p, i) in items" :key="p.id" role="option" :aria-selected="i === active" tabindex="-1" class="picker__item" :class="{ active: i === active }" @mousedown.prevent="choose(p)" @mouseenter="active = i">
        <span class="picker__main"><span class="cell-title">{{ p.name }}</span><span class="cell-sub mono">{{ p.sku }}{{ p.barcode ? ` · ${p.barcode}` : '' }}</span></span>
        <span class="picker__meta"><span class="tabular">{{ formatMoney(p.sellingPrice, p.currency) }}</span><span v-if="p.trackInventory" class="cell-sub" :class="{ 'num-neg': Number(p.onHand) <= 0 }">{{ formatQuantity(p.onHand) }} in stock</span></span>
      </li>
    </ul>
  </div>
</template>
<style scoped>
.picker { position: relative; }
.picker__box { display: flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-3); }
.picker__icon { width: 16px; height: 16px; color: var(--text-subtle); }
.picker__input { flex: 1; height: 100%; border: 0; outline: 0; background: transparent; }
.picker__list { position: absolute; z-index: var(--z-dropdown); top: calc(100% + 6px); left: 0; right: 0; margin: 0; padding: 6px; list-style: none; background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); max-height: 360px; overflow: auto; }
.picker__item { display: flex; justify-content: space-between; gap: var(--space-3); padding: 8px 10px; border-radius: var(--radius-md); cursor: pointer; }
.picker__item.active { background: var(--surface-hover); }
.picker__main, .picker__meta { display: flex; flex-direction: column; min-width: 0; }
.picker__meta { align-items: flex-end; flex-shrink: 0; }
.picker__empty { padding: 12px; color: var(--text-muted); }
</style>
