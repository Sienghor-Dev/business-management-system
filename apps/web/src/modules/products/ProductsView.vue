<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Download, Package, Plus, Upload } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiEmptyState, UiFilterPanel, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, formatMoney, formatQuantity, type Column } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, Product } from '@/app/types';
import ProductFormDrawer from './ProductFormDrawer.vue';
import ImportProductsModal from './ImportProductsModal.vue';

const route = useRoute();
const router = useRouter();
const session = useSession();
const search = ref((route.query.search as string) ?? '');
const categoryId = ref<string | null>((route.query.categoryId as string) ?? null);
const status = ref<'active' | 'inactive' | 'all'>('active');
const stock = ref<'all' | 'low' | 'out'>((route.query.stock as 'low') ?? 'all');
const forSale = ref<'all' | 'true' | 'false'>((route.query.forSale as 'false') ?? 'all');
const page = ref(1);
const sort = ref<{ key: string; order: 'asc' | 'desc' } | null>({ key: 'name', order: 'asc' });
const formOpen = ref(route.query.new === '1');
const importOpen = ref(false);
watch([search, categoryId, status, stock, forSale], () => (page.value = 1));

const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, categoryId: categoryId.value, status: status.value, stock: stock.value, forSale: forSale.value === 'all' ? undefined : forSale.value, sort: sort.value?.key, order: sort.value?.order }));
const products = useApiQuery(computed(() => ['products', query.value]), () => api.get<Paged<Product>>('/products', query.value), { keepPrevious: true });
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const activeFilters = computed(() => [categoryId.value, status.value !== 'active', stock.value !== 'all', forSale.value !== 'all'].filter(Boolean).length);
const showValue = computed(() => products.data.value?.data.some((p) => p.stockValue !== undefined));

const columns = computed<Column<Product>[]>(() => [
  { key: 'name', label: 'Product', sortable: true },
  { key: 'categoryName', label: 'Category', hideBelow: 'md' },
  { key: 'sellingPrice', label: 'Price', align: 'right', sortable: true, hideBelow: 'sm' },
  { key: 'onHand', label: 'On hand', align: 'right', sortable: true, value: (p) => p.onHand },
  ...(showValue.value ? [{ key: 'stockValue', label: 'Stock value', align: 'right' as const, hideBelow: 'lg' as const }] : []),
  { key: 'status', label: 'Status', hideBelow: 'sm' },
]);
function stockTone(p: Product) {
  if (!p.trackInventory || p.productType === 'service' || p.hasVariants) return null;
  const q = Number(p.onHand);
  if (q <= 0) return 'out';
  if (Number(p.minStock) > 0 && q <= Number(p.minStock)) return 'low';
  return null;
}
function clear() {
  categoryId.value = null;
  status.value = 'active';
  stock.value = 'all';
  forSale.value = 'all';
}
</script>

<template>
  <div class="page">
    <UiPageHeader title="Products" description="Everything you stock and sell.">
      <template #actions>
        <UiButton :icon="Download" @click="api.download('/products/export', {}, 'products.csv')">Export</UiButton>
        <UiPermissionGate permission="products.import"><UiButton :icon="Upload" @click="importOpen = true">Import</UiButton></UiPermissionGate>
        <UiPermissionGate permission="products.create"><UiButton variant="primary" :icon="Plus" @click="formOpen = true">New product</UiButton></UiPermissionGate>
      </template>
    </UiPageHeader>

    <UiCard flush :padded="false">
      <UiFilterPanel :active-count="activeFilters" @clear="clear">
        <template #search><UiSearchInput v-model="search" placeholder="Search name, SKU or scan barcode" hotkey /></template>
        <UiSelect v-model="categoryId" :options="(categories.data.value ?? []).map((c) => ({ value: c.id, label: c.name }))" placeholder="All categories" aria-label="Category" />
        <UiSelect v-model="stock" :options="[{ value: 'all', label: 'Any stock level' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }]" aria-label="Stock level" />
        <UiSelect v-model="forSale" :options="[{ value: 'all', label: 'Sold and supplies' }, { value: 'true', label: 'Sold at the till' }, { value: 'false', label: 'Ingredients and supplies' }]" aria-label="Sold at the till" />
        <UiSelect v-model="status" :options="[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All statuses' }]" aria-label="Status" />
      </UiFilterPanel>
      <UiDataTable v-model:sort="sort" :columns="columns" :rows="products.data.value?.data" :loading="products.isFetching.value" clickable @row-click="(p) => router.push(`/products/${p.id}`)">
        <template #cell-name="{ row }">
          <div class="cell-title">{{ row.name }}</div>
          <div class="cell-sub"><span class="mono">{{ row.sku }}</span><template v-if="row.hasVariants"> · has variants</template><template v-if="row.productType === 'service'"> · service</template></div>
        </template>
        <template #cell-categoryName="{ row }"><span class="muted">{{ row.categoryName ?? '—' }}</span></template>
        <template #cell-sellingPrice="{ row }">{{ formatMoney(row.sellingPrice, row.currency) }}</template>
        <template #cell-onHand="{ row }">
          <span v-if="!row.trackInventory || row.hasVariants" class="subtle">—</span>
          <span v-else :class="{ 'num-neg': stockTone(row) === 'out' }">{{ formatQuantity(row.onHand) }} <span class="subtle">{{ row.unitCode }}</span></span>
        </template>
        <template #cell-stockValue="{ row }">{{ formatMoney(row.stockValue, session.currency) }}</template>
        <template #cell-status="{ row }">
          <UiStatusBadge v-if="row.status === 'inactive'" status="inactive" />
          <UiStatusBadge v-else-if="stockTone(row)" :status="stockTone(row)!" :label="stockTone(row) === 'out' ? 'Out of stock' : 'Low stock'" />
          <UiStatusBadge v-else status="active" />
        </template>
        <template #empty>
          <UiEmptyState :icon="Package" :title="search || activeFilters ? 'No matching products' : 'Add your first product'" :description="search || activeFilters ? 'Try a different search or clear the filters.' : 'Create products one by one or import them from a spreadsheet.'">
            <UiPermissionGate v-if="!search && !activeFilters" permission="products.create">
              <UiButton :icon="Upload" @click="importOpen = true">Import CSV</UiButton>
              <UiButton variant="primary" :icon="Plus" @click="formOpen = true">New product</UiButton>
            </UiPermissionGate>
          </UiEmptyState>
        </template>
      </UiDataTable>
      <UiPagination v-if="products.data.value?.meta.total" v-model:page="page" :page-size="25" :total="products.data.value.meta.total" />
    </UiCard>

    <ProductFormDrawer v-model:open="formOpen" @saved="(p) => router.push(`/products/${p.id}`)" />
    <ImportProductsModal v-model:open="importOpen" />
  </div>
</template>
