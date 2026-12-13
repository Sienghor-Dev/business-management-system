<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Archive, ArchiveRestore, ArrowUp, Coins, Layers, Pencil, Plus, Receipt, Tag, Trash2, Truck } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiFormField, UiModal, UiPageHeader, UiPermissionGate, UiSelect, UiSkeleton, UiStatusBadge, UiTextInput, UiCurrencyInput, formatDateTime, formatMoney, formatQuantity, useConfirm } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Movement, OptionGroup, ProductDetail, Recipe } from '@/app/types';
import IngredientsEditor, { type IngredientRow } from './recipes/IngredientsEditor.vue';
import ProductFormDrawer from './ProductFormDrawer.vue';
import RevalueStockModal from '../finance/RevalueStockModal.vue';
import { MOVEMENT_LABELS } from '../inventory/labels';

const route = useRoute();
const session = useSession();
const confirm = useConfirm();
const id = computed(() => route.params.id as string);
const product = useApiQuery(computed(() => ['product', id.value]), () => api.get<{ data: ProductDetail }>(`/products/${id.value}`).then((r) => r.data));
const movements = useApiQuery(computed(() => ['products', 'movements', id.value]), () => api.get<Paged<Movement>>('/stock/movements', { productId: id.value, pageSize: 20 }), { enabled: () => session.can('stock.view') });
const editOpen = ref(false);

// Item options (Advanced POS): the groups this product offers at the till, in order.
const optionsOn = computed(() => session.hasFeature('pos_advanced.options'));
// Labels (Pro): this product's, or each of its variants'.
const labelsOn = computed(() => session.hasFeature('pos_advanced.hardware'));
const productOptions = useApiQuery(computed(() => ['product-options', id.value]), () => api.get<{ data: OptionGroup[] }>(`/products/${id.value}/option-groups`).then((r) => r.data), { enabled: () => optionsOn.value });
const allGroups = useApiQuery(['option-groups'], () => api.get<{ data: OptionGroup[] }>('/option-groups').then((r) => r.data), { enabled: () => optionsOn.value && session.can('options.manage') });
const editingOptions = ref(false);
const chosenGroups = ref<string[]>([]);
const groupName = (gid: string) => allGroups.data.value?.find((g) => g.id === gid)?.name ?? productOptions.data.value?.find((g) => g.id === gid)?.name ?? '';
const addableGroups = computed(() => (allGroups.data.value ?? []).filter((g) => !chosenGroups.value.includes(g.id)).map((g) => ({ value: g.id, label: g.active ? g.name : `${g.name} (not offered)` })));
function startOptions() {
  chosenGroups.value = (productOptions.data.value ?? []).map((g) => g.id);
  editingOptions.value = true;
}
const saveOptions = useApiMutation(() => api.put(`/products/${id.value}/option-groups`, { groupIds: chosenGroups.value }), {
  success: 'Options saved',
  invalidate: [['product-options'], ['option-groups']],
  onSuccess: () => (editingOptions.value = false),
});
// Recipes (Pro): what one unit of a product made to order uses.
const recipesOn = computed(() => session.hasFeature('pos_advanced.recipes'));
const recipe = useApiQuery(computed(() => ['recipe', id.value]), () => api.get<{ data: Recipe }>(`/products/${id.value}/recipe`).then((r) => r.data), { enabled: () => recipesOn.value });
const editingRecipe = ref(false);
const recipeRows = ref<IngredientRow[]>([]);
function startRecipe() {
  recipeRows.value = (recipe.data.value?.lines ?? []).map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity }));
  if (!recipeRows.value.length) recipeRows.value.push({ ingredientId: null, quantity: '' });
  editingRecipe.value = true;
}
const recipeBody = computed(() => ({ lines: recipeRows.value.filter((r) => r.ingredientId && Number(r.quantity) > 0).map((r) => ({ ingredientId: r.ingredientId, quantity: r.quantity })) }));
const saveRecipe = useApiMutation(() => api.put(`/products/${id.value}/recipe`, recipeBody.value), {
  success: () => (recipeBody.value.lines.length ? 'Recipe saved' : 'Recipe removed'),
  invalidate: [['recipe'], ['product'], ['products']],
  onSuccess: () => (editingRecipe.value = false),
});
async function askSaveRecipe() {
  if (recipeBody.value.lines.length && p.value?.trackInventory) {
    const r = await confirm({ title: 'Count ingredients instead?', message: `"${p.value.name}" will stop keeping stock of its own: each sale takes its ingredients off stock instead.`, confirmLabel: 'Save recipe' });
    if (!r.confirmed) return;
  }
  saveRecipe.mutate(undefined);
}
const p = computed(() => product.data.value);
const total = computed(() => p.value?.balances.reduce((s, b) => s + Number(b.quantity), 0) ?? 0);
// Inventory costing: correct what the stock on hand cost (e.g. stock added without a cost).
const canRevalue = computed(() => !!p.value?.trackInventory && !p.value.hasVariants && total.value > 0 && session.hasFeature('finance.costing', 'write') && session.can('costing.manage'));
const revalueOpen = ref(false);

const toggle = useApiMutation((active: boolean) => api.post(`/products/${id.value}/${active ? 'activate' : 'deactivate'}`), { success: 'Product updated', invalidate: [['product'], ['products']] });
async function setActive(active: boolean) {
  if (!active) {
    const r = await confirm({ title: 'Deactivate product?', message: 'It will no longer be available for sale. History is kept and you can reactivate it at any time.', confirmLabel: 'Deactivate', tone: 'danger' });
    if (!r.confirmed) return;
  }
  toggle.mutate(active);
}

const variantsOpen = ref(false);
const variantRows = reactive<{ sku: string; attr: string; value: string; price: string }[]>([]);
function openVariants() {
  variantRows.splice(0, variantRows.length, { sku: `${p.value?.sku}-`, attr: 'Size', value: '', price: '' });
  variantsOpen.value = true;
}
const createVariants = useApiMutation(
  () => api.post(`/products/${id.value}/variants`, { variants: variantRows.map((v) => ({ sku: v.sku, attributes: { [v.attr || 'Option']: v.value }, sellingPrice: v.price || undefined })) }),
  { success: 'Variants created', invalidate: [['product'], ['products']], onSuccess: () => (variantsOpen.value = false) },
);
</script>

<template>
  <div class="page">
    <template v-if="p">
      <UiPageHeader :title="p.name" :breadcrumbs="[{ label: 'Products', to: '/products' }, { label: p.sku }]">
        <template #badge><UiStatusBadge :status="p.status" /></template>
        <template #actions>
          <UiPermissionGate :permission="['sales.view', 'sales.view_all']"><RouterLink :to="`/sales?productId=${p.id}`" class="ui-btn"><Receipt /> Sales</RouterLink></UiPermissionGate>
          <UiPermissionGate permission="stock.receive"><RouterLink v-if="p.trackInventory && !p.hasVariants" :to="`/inventory/operations/new?type=receipt&productId=${p.id}`" class="ui-btn"><Truck /> Receive</RouterLink></UiPermissionGate>
          <RouterLink v-if="labelsOn" :to="`/labels?ids=${(p.hasVariants && p.variants?.length ? p.variants.map((v) => v.id) : [p.id]).join(',')}`" class="ui-btn"><Tag /> Print labels</RouterLink>
          <UiButton v-if="canRevalue" :icon="Coins" @click="revalueOpen = true">Revalue</UiButton>
          <UiPermissionGate permission="products.create"><UiButton v-if="!p.parentId && p.productType === 'stock'" :icon="Layers" @click="openVariants">Add variants</UiButton></UiPermissionGate>
          <UiPermissionGate permission="products.deactivate">
            <UiButton v-if="p.status === 'active'" :icon="Archive" @click="setActive(false)">Deactivate</UiButton>
            <UiButton v-else :icon="ArchiveRestore" @click="setActive(true)">Reactivate</UiButton>
          </UiPermissionGate>
          <UiPermissionGate permission="products.edit"><UiButton variant="primary" :icon="Pencil" @click="editOpen = true">Edit</UiButton></UiPermissionGate>
        </template>
      </UiPageHeader>

      <section class="metrics">
        <div class="ui-card fact"><span class="muted">Selling price</span><strong>{{ formatMoney(p.sellingPrice, p.currency) }}</strong></div>
        <div v-if="p.trackInventory && !p.hasVariants" class="ui-card fact"><span class="muted">On hand</span><strong :class="{ 'num-neg': total <= 0 }">{{ formatQuantity(total) }}</strong></div>
        <div v-if="p.trackInventory && !p.hasVariants" class="ui-card fact"><span class="muted">Minimum stock</span><strong>{{ formatQuantity(p.minStock) }}</strong></div>
        <div v-if="p.lastPurchaseCost !== undefined" class="ui-card fact"><span class="muted">Last purchase cost</span><strong>{{ p.lastPurchaseCost ? formatMoney(p.lastPurchaseCost, session.currency) : '—' }}</strong></div>
        <div v-if="p.balances[0]?.averageCost !== undefined" class="ui-card fact"><span class="muted">Average cost</span><strong>{{ formatMoney(p.balances[0]?.averageCost, session.currency) }}</strong></div>
      </section>

      <RevalueStockModal v-if="canRevalue" v-model:open="revalueOpen" :product-id="p.id" />

      <div class="split">
        <div class="ui-stack">
          <UiCard v-if="p.hasVariants" title="Variants" flush>
            <UiDataTable :columns="[{ key: 'name', label: 'Variant' }, { key: 'sku', label: 'SKU' }, { key: 'sellingPrice', label: 'Price', align: 'right' }]" :rows="p.variants" clickable @row-click="(v) => $router.push(`/products/${v.id}`)">
              <template #cell-name="{ row }">{{ Object.values(row.variantAttributes ?? {}).join(' / ') }}</template>
              <template #cell-sku="{ row }"><span class="mono">{{ row.sku }}</span></template>
              <template #cell-sellingPrice="{ row }">{{ formatMoney(row.sellingPrice, row.currency) }}</template>
            </UiDataTable>
          </UiCard>
          <UiCard v-if="session.can('stock.view') && !p.hasVariants && p.trackInventory" title="Stock history" description="Every change to this product's stock, newest first." flush>
            <UiDataTable
              :columns="[{ key: 'occurredAt', label: 'Date' }, { key: 'type', label: 'Movement' }, { key: 'quantity', label: 'Change', align: 'right' }, { key: 'quantityAfter', label: 'Balance', align: 'right' }, { key: 'userName', label: 'By', hideBelow: 'md' }]"
              :rows="movements.data.value?.data"
              :loading="movements.isLoading.value"
              dense
              empty-title="No stock movements yet"
            >
              <template #cell-occurredAt="{ row }"><span class="muted">{{ formatDateTime(row.occurredAt, session.timezone) }}</span></template>
              <template #cell-type="{ row }"><div class="cell-title">{{ MOVEMENT_LABELS[row.type] ?? row.type }}</div><div class="cell-sub">{{ row.referenceNo }} · {{ row.reason }}</div></template>
              <template #cell-quantity="{ row }"><span :class="Number(row.quantity) < 0 ? 'num-neg' : 'num-pos'">{{ Number(row.quantity) > 0 ? '+' : '' }}{{ formatQuantity(row.quantity) }}</span></template>
              <template #cell-quantityAfter="{ row }">{{ formatQuantity(row.quantityAfter) }}</template>
            </UiDataTable>
          </UiCard>
        </div>
        <div class="ui-stack">
          <UiCard title="Details">
            <dl class="kv">
              <dt>SKU</dt><dd class="mono">{{ p.sku }}</dd>
              <dt>Barcode</dt><dd class="mono">{{ p.barcode ?? '—' }}</dd>
              <dt>Type</dt><dd>{{ p.productType === 'service' ? 'Service' : 'Stock item' }}</dd>
              <dt>Inventory</dt><dd>{{ p.trackInventory ? 'Tracked' : recipe.data.value?.lines.length ? 'Made from its recipe' : 'Not tracked' }}</dd>
              <dt>At the till</dt><dd>{{ p.forSale === false ? 'Not sold (ingredient or supply)' : 'Sold' }}</dd>
              <template v-if="p.variantAttributes"><dt>Options</dt><dd>{{ Object.entries(p.variantAttributes).map(([k, v]) => `${k}: ${v}`).join(', ') }}</dd></template>
            </dl>
            <p v-if="p.description" class="desc">{{ p.description }}</p>
          </UiCard>
          <UiCard v-if="optionsOn && !p.hasVariants" title="Item options" description="Choices offered at the till, in this order.">
            <template #actions>
              <UiPermissionGate permission="options.manage"><UiButton v-if="!editingOptions" size="sm" variant="ghost" :icon="Pencil" @click="startOptions">Change</UiButton></UiPermissionGate>
            </template>
            <template v-if="!editingOptions">
              <ul v-if="productOptions.data.value?.length" class="opts">
                <li v-for="g in productOptions.data.value" :key="g.id"><strong>{{ g.name }}</strong><span class="muted">{{ g.options.filter((o) => o.active).map((o) => o.name).join(', ') }}</span></li>
              </ul>
              <p v-else class="muted none">None. Customers buy it as it is.</p>
            </template>
            <div v-else class="ui-stack">
              <ul class="opts opts--edit">
                <li v-for="(gid, i) in chosenGroups" :key="gid">
                  <span class="grow">{{ groupName(gid) }}</span>
                  <UiButton size="sm" variant="ghost" icon-only :icon="ArrowUp" label="Move up" :disabled="i === 0" @click="chosenGroups.splice(i - 1, 0, chosenGroups.splice(i, 1)[0]!)" />
                  <UiButton size="sm" variant="ghost" icon-only :icon="Trash2" :label="`Remove ${groupName(gid)}`" @click="chosenGroups.splice(i, 1)" />
                </li>
              </ul>
              <UiSelect
                v-if="addableGroups.length"
                :model-value="null"
                :options="addableGroups"
                placeholder="Add an option group…"
                aria-label="Add an option group"
                @update:model-value="(v?: string | null) => { if (v) chosenGroups.push(v); }"
              />
              <p v-else-if="!allGroups.data.value?.length" class="muted none">No option groups yet. <RouterLink to="/item-options">Create one</RouterLink>.</p>
              <div class="actions-row">
                <UiButton size="sm" @click="editingOptions = false">Cancel</UiButton>
                <UiButton size="sm" variant="primary" :loading="saveOptions.isPending.value" @click="saveOptions.mutate(undefined)">Save</UiButton>
              </div>
            </div>
          </UiCard>
          <UiCard v-if="recipesOn && !p.hasVariants && !recipe.data.value?.usedAsIngredient && (recipe.data.value?.lines.length || session.can('recipes.manage'))" title="Recipe" description="What one unit uses. Each sale takes these off the store's stock.">
            <template #actions>
              <UiPermissionGate permission="recipes.manage"><UiButton v-if="!editingRecipe" size="sm" variant="ghost" :icon="Pencil" @click="startRecipe">{{ recipe.data.value?.lines.length ? 'Change' : 'Add' }}</UiButton></UiPermissionGate>
            </template>
            <template v-if="!editingRecipe">
              <ul v-if="recipe.data.value?.lines.length" class="locs recipe">
                <li v-for="l in recipe.data.value.lines" :key="l.ingredientId">
                  <RouterLink :to="`/products/${l.ingredientId}`">{{ l.name }}</RouterLink>
                  <span class="tabular">{{ formatQuantity(l.quantity) }}{{ l.unitCode ? ` ${l.unitCode}` : '' }}<span v-if="l.cost !== undefined" class="muted"> · {{ formatMoney(l.cost, session.currency) }}</span></span>
                </li>
                <li v-if="recipe.data.value.cost !== undefined"><strong>Cost of one</strong><strong class="tabular">{{ formatMoney(recipe.data.value.cost, session.currency) }}</strong></li>
              </ul>
              <p v-else class="muted none">None. Add one for drinks and dishes made to order, so their ingredients are counted.</p>
            </template>
            <div v-else class="ui-stack">
              <IngredientsEditor v-model="recipeRows" :exclude-id="p.id" />
              <div class="actions-row">
                <UiButton size="sm" @click="editingRecipe = false">Cancel</UiButton>
                <UiButton size="sm" variant="primary" :loading="saveRecipe.isPending.value" @click="askSaveRecipe">Save</UiButton>
              </div>
            </div>
          </UiCard>
          <UiCard v-if="p.trackInventory && !p.hasVariants" title="By location" flush>
            <ul class="locs">
              <li v-for="b in p.balances" :key="b.locationId"><span>{{ b.locationName }}</span><strong class="tabular">{{ formatQuantity(b.quantity) }}</strong></li>
              <li v-if="!p.balances.length" class="muted">No stock recorded yet</li>
            </ul>
          </UiCard>
        </div>
      </div>
      <ProductFormDrawer v-model:open="editOpen" :product="p" />
      <UiModal v-model:open="variantsOpen" title="Add variants" description="Each variant has its own SKU and stock. The parent product becomes a group and is no longer sold directly." size="lg">
        <div class="ui-stack">
          <div v-for="(v, i) in variantRows" :key="i" class="variant-row">
            <UiFormField label="Option"><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="v.attr" placeholder="Size" /></template></UiFormField>
            <UiFormField label="Value"><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="v.value" placeholder="M" /></template></UiFormField>
            <UiFormField label="SKU"><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="v.sku" class="mono" /></template></UiFormField>
            <UiFormField label="Price"><template #default="{ id: fid }"><UiCurrencyInput :id="fid" v-model="v.price" :currency="session.currency" /></template></UiFormField>
            <UiButton variant="ghost" icon-only :icon="Trash2" label="Remove" :disabled="variantRows.length === 1" @click="variantRows.splice(i, 1)" />
          </div>
          <!-- One note for all rows: a hint inside the row would push its input out of line with the others (align-items: end). -->
          <p class="muted variant-note">Leave Price blank to use the parent's price.</p>
          <UiButton variant="ghost" :icon="Plus" @click="variantRows.push({ sku: `${p.sku}-`, attr: variantRows[0]?.attr ?? 'Size', value: '', price: '' })">Add another</UiButton>
        </div>
        <template #footer>
          <UiButton @click="variantsOpen = false">Cancel</UiButton>
          <UiButton variant="primary" :loading="createVariants.isPending.value" :disabled="variantRows.some((v) => !v.value || !v.sku)" @click="createVariants.mutate(undefined)">Create {{ variantRows.length }} variant{{ variantRows.length > 1 ? 's' : '' }}</UiButton>
        </template>
      </UiModal>
    </template>
    <div v-else class="ui-stack"><UiSkeleton height="32px" width="40%" /><UiSkeleton height="120px" /><UiSkeleton height="300px" /></div>
  </div>
</template>
<style scoped>
.opts { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.opts li { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-sm); }
.opts--edit li { flex-direction: row; align-items: center; gap: var(--space-1); padding: 4px 0 4px var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md, 8px); }
.grow { flex: 1; min-width: 0; font-weight: var(--weight-medium); }
.none { margin: 0; font-size: var(--text-sm); }
.actions-row { display: flex; justify-content: flex-end; gap: var(--space-2); }
.fact { padding: var(--space-4) var(--space-5); display: flex; flex-direction: column; gap: 4px; }
.fact strong { font-size: var(--text-xl); letter-spacing: -0.02em; }
.desc { margin-top: var(--space-4); color: var(--text-muted); white-space: pre-line; }
.locs { list-style: none; margin: 0; padding: 0; }
.locs li { display: flex; justify-content: space-between; padding: 10px var(--space-5); border-bottom: 1px solid var(--border); }
.locs li:last-child { border-bottom: 0; }
.recipe li { padding: 8px 0; gap: var(--space-3); }
.variant-row { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 1.2fr) auto; gap: var(--space-2); align-items: end; }
.variant-note { margin: 0; font-size: var(--text-xs); }
@media (max-width: 720px) { .variant-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
</style>
