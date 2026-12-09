<script setup lang="ts">
import { computed } from 'vue';
import { Plus, Trash2 } from 'lucide-vue-next';
import { UiButton, UiNumberInput, UiSelect } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import type { Product } from '@/app/types';

/**
 * Recipes (Pro): rows of ingredient + quantity. Ingredients are stock items whose stock is tracked; supplies
 * not sold at the till are listed first. With `allowNegative` (options), a row can take an ingredient away.
 */
export interface IngredientRow { ingredientId: string | null; quantity: string }
const rows = defineModel<IngredientRow[]>({ required: true });
const props = defineProps<{ excludeId?: string; allowNegative?: boolean; label?: string }>();

const candidates = useApiQuery(['products', 'ingredients'], async () => {
  const [supplies, sold] = await Promise.all([
    api.get<Paged<Product>>('/products', { forSale: 'false', status: 'active', pageSize: 200, sort: 'name', order: 'asc' }),
    api.get<Paged<Product>>('/products', { forSale: 'true', status: 'active', pageSize: 200, sort: 'name', order: 'asc' }),
  ]);
  const usable = (p: Product) => p.productType === 'stock' && p.trackInventory && !p.hasVariants;
  return [...supplies.data.filter(usable), ...sold.data.filter(usable)];
});
const unitOf = (id: string | null) => candidates.data.value?.find((p) => p.id === id)?.unitCode ?? '';
const options = (current: string | null) =>
  (candidates.data.value ?? [])
    .filter((p) => p.id !== props.excludeId && (p.id === current || !rows.value.some((r) => r.ingredientId === p.id)))
    .map((p) => ({ value: p.id, label: p.forSale === false ? p.name : `${p.name} (also sold)` }));
const empty = computed(() => !candidates.isLoading.value && !(candidates.data.value ?? []).some((p) => p.id !== props.excludeId));
</script>
<template>
  <div class="ing">
    <div v-for="(r, i) in rows" :key="i" class="ing__row">
      <UiSelect v-model="r.ingredientId" :options="options(r.ingredientId)" placeholder="Choose an ingredient" :aria-label="`Ingredient ${i + 1}`" />
      <UiNumberInput v-model="r.quantity" :allow-negative="allowNegative" :suffix="unitOf(r.ingredientId) || undefined" :aria-label="`Ingredient ${i + 1} quantity`" placeholder="0" />
      <UiButton size="sm" variant="ghost" icon-only :icon="Trash2" :label="`Remove ingredient ${i + 1}`" @click="rows.splice(i, 1)" />
    </div>
    <p v-if="empty" class="muted none">No ingredients yet. Add the items you use (milk, coffee beans, cups) as products that keep stock, with "Sold at the till" off.</p>
    <UiButton v-else variant="ghost" size="sm" :icon="Plus" @click="rows.push({ ingredientId: null, quantity: '' })">{{ label ?? 'Add ingredient' }}</UiButton>
  </div>
</template>
<style scoped>
.ing { display: flex; flex-direction: column; gap: var(--space-2); }
.ing__row { display: grid; grid-template-columns: minmax(0, 1.6fr) minmax(0, 1fr) auto; gap: var(--space-2); align-items: center; }
.none { margin: 0; font-size: var(--text-sm); }
</style>
