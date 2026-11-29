<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Download, Plus } from 'lucide-vue-next';
import { UiCard, UiDataTable, UiDatePicker, UiFilterPanel, UiMetricCard, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, UiTabs, formatDateTime, formatMoney, formatQuantity, UiButton } from '@bms/ui';
import { Boxes, AlertTriangle, PackageX, Coins } from 'lucide-vue-next';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Location, Movement, Product } from '@/app/types';
import { MOVEMENT_LABELS } from './labels';

const route = useRoute();
const router = useRouter();
const session = useSession();
const tab = ref((route.query.tab as string) ?? 'levels');
watch(tab, (t) => router.replace({ query: { ...route.query, tab: t } }));

const summary = useApiQuery(['stock', 'summary'], () => api.get<{ data: { products: number; totalQuantity: string; totalValue?: string; lowStock: number; outOfStock: number } }>('/stock/summary').then((r) => r.data));
const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));

// Stock levels
const search = ref('');
const locationId = ref<string | null>(null);
const stock = ref<'all' | 'low' | 'out'>('all');
const page = ref(1);
const levelsQuery = computed(() => ({ page: page.value, pageSize: 25, search: search.value, locationId: locationId.value, stock: stock.value, includeVariantParents: false, sort: 'name', order: 'asc' }));
const levels = useApiQuery(computed(() => ['products', 'levels', levelsQuery.value]), () => api.get<Paged<Product>>('/products', levelsQuery.value), { keepPrevious: true, enabled: () => tab.value === 'levels' });

// Movements
const mSearch = ref('');
const mType = ref<string | null>(null);
const mFrom = ref<string | null>(null);
const mTo = ref<string | null>(null);
const mPage = ref(1);
watch([mSearch, mType, mFrom, mTo, locationId], () => (mPage.value = 1));
const movementsQuery = computed(() => ({ page: mPage.value, pageSize: 30, search: mSearch.value, type: mType.value, from: mFrom.value, to: mTo.value, locationId: locationId.value }));
const movements = useApiQuery(computed(() => ['stock', 'movements', movementsQuery.value]), () => api.get<Paged<Movement>>('/stock/movements', movementsQuery.value), { keepPrevious: true, enabled: () => tab.value === 'movements' });
const showCosts = computed(() => movements.data.value?.data.some((m) => m.totalCost !== undefined));
</script>

<template>
  <div class="page">
    <UiPageHeader title="Inventory" description="Stock levels across your locations and the full movement history.">
      <template #actions>
        <UiButton :icon="Download" @click="api.download(tab === 'levels' ? '/reports/inventory/current' : '/reports/inventory/movements', { format: 'csv', locationId, stock: tab === 'levels' ? stock : undefined }, `${tab}.csv`)">Export</UiButton>
        <UiPermissionGate :permission="['stock.receive', 'stock.issue', 'stock.adjust']"><RouterLink to="/inventory/operations/new" class="ui-btn ui-btn--primary"><Plus /> Record stock</RouterLink></UiPermissionGate>
      </template>
    </UiPageHeader>
    <section class="metrics">
      <UiMetricCard label="Units on hand" :value="Number(summary.data.value?.totalQuantity ?? 0)" :format="(n) => formatQuantity(n.toFixed(0))" :icon="Boxes" :loading="summary.isLoading.value" :hint="`${summary.data.value?.products ?? 0} products`" />
      <UiMetricCard v-if="summary.data.value?.totalValue !== undefined" label="Inventory value" :value="Number(summary.data.value.totalValue)" :format="(n) => formatMoney(n, session.currency)" :icon="Coins" tone="success" hint="Moving average cost" />
      <UiMetricCard label="Low stock" :value="summary.data.value?.lowStock ?? 0" :icon="AlertTriangle" tone="warning" :loading="summary.isLoading.value" />
      <UiMetricCard label="Out of stock" :value="summary.data.value?.outOfStock ?? 0" :icon="PackageX" tone="danger" :loading="summary.isLoading.value" />
    </section>
    <UiCard flush :padded="false">
      <div class="tabs-wrap"><UiTabs v-model="tab" :tabs="[{ key: 'levels', label: 'Stock levels' }, { key: 'movements', label: 'Movement history' }]" /></div>
      <template v-if="tab === 'levels'">
        <UiFilterPanel :active-count="[locationId, stock !== 'all'].filter(Boolean).length" @clear="locationId = null; stock = 'all'">
          <template #search><UiSearchInput v-model="search" placeholder="Search products" /></template>
          <UiSelect v-if="(locations.data.value?.length ?? 0) > 1" v-model="locationId" :options="(locations.data.value ?? []).map((l) => ({ value: l.id, label: l.name }))" placeholder="All locations" aria-label="Location" />
          <UiSelect v-model="stock" :options="[{ value: 'all', label: 'All stock levels' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }]" aria-label="Stock level" />
        </UiFilterPanel>
        <UiDataTable
          :columns="[{ key: 'name', label: 'Product' }, { key: 'categoryName', label: 'Category', hideBelow: 'md' }, { key: 'minStock', label: 'Minimum', align: 'right', hideBelow: 'sm' }, { key: 'onHand', label: 'On hand', align: 'right' }, ...(levels.data.value?.data[0]?.stockValue !== undefined ? [{ key: 'stockValue', label: 'Value', align: 'right' as const }] : []), { key: 'state', label: '' }]"
          :rows="levels.data.value?.data.filter((p) => p.trackInventory && p.productType === 'stock')"
          :loading="levels.isFetching.value"
          clickable
          empty-title="No stock-tracked products"
          @row-click="(p) => router.push(`/products/${p.id}`)"
        >
          <template #cell-name="{ row }"><div class="cell-title">{{ row.name }}</div><div class="cell-sub mono">{{ row.sku }}</div></template>
          <template #cell-minStock="{ row }"><span class="muted">{{ formatQuantity(row.minStock) }}</span></template>
          <template #cell-onHand="{ row }"><strong :class="{ 'num-neg': Number(row.onHand) <= 0 }">{{ formatQuantity(row.onHand) }}</strong> <span class="subtle">{{ row.unitCode }}</span></template>
          <template #cell-stockValue="{ row }">{{ formatMoney(row.stockValue, session.currency) }}</template>
          <template #cell-state="{ row }">
            <UiStatusBadge v-if="Number(row.onHand) <= 0" status="out" label="Out" />
            <UiStatusBadge v-else-if="Number(row.minStock) > 0 && Number(row.onHand) <= Number(row.minStock)" status="low" label="Low" />
          </template>
        </UiDataTable>
        <UiPagination v-if="levels.data.value?.meta.total" v-model:page="page" :page-size="25" :total="levels.data.value.meta.total" />
      </template>
      <template v-else>
        <UiFilterPanel :active-count="[mType, mFrom, mTo, locationId].filter(Boolean).length" @clear="mType = mFrom = mTo = locationId = null">
          <template #search><UiSearchInput v-model="mSearch" placeholder="Product, reference or reason" /></template>
          <UiSelect v-model="mType" :options="Object.entries(MOVEMENT_LABELS).map(([value, label]) => ({ value, label }))" placeholder="All movement types" aria-label="Type" />
          <UiSelect v-if="(locations.data.value?.length ?? 0) > 1" v-model="locationId" :options="(locations.data.value ?? []).map((l) => ({ value: l.id, label: l.name }))" placeholder="All locations" aria-label="Location" />
          <UiDatePicker v-model="mFrom" aria-label="From" />
          <UiDatePicker v-model="mTo" aria-label="To" />
        </UiFilterPanel>
        <UiDataTable
          :columns="[{ key: 'occurredAt', label: 'Date' }, { key: 'productName', label: 'Product' }, { key: 'type', label: 'Movement' }, { key: 'quantity', label: 'Change', align: 'right' }, { key: 'quantityAfter', label: 'Balance', align: 'right', hideBelow: 'sm' }, ...(showCosts ? [{ key: 'totalCost', label: 'Value', align: 'right' as const, hideBelow: 'md' as const }] : []), { key: 'userName', label: 'By', hideBelow: 'md' }]"
          :rows="movements.data.value?.data"
          :loading="movements.isFetching.value"
          dense
          empty-title="No movements match"
        >
          <template #cell-occurredAt="{ row }"><span class="muted nowrap">{{ formatDateTime(row.occurredAt, session.timezone) }}</span></template>
          <template #cell-productName="{ row }"><RouterLink :to="`/products/${row.productId}`" class="cell-title">{{ row.productName }}</RouterLink><div class="cell-sub">{{ row.locationName }}</div></template>
          <template #cell-type="{ row }"><div>{{ MOVEMENT_LABELS[row.type] ?? row.type }}</div><div class="cell-sub">{{ row.referenceNo }} · {{ row.reason }}</div></template>
          <template #cell-quantity="{ row }"><span :class="Number(row.quantity) < 0 ? 'num-neg' : 'num-pos'">{{ Number(row.quantity) > 0 ? '+' : '' }}{{ formatQuantity(row.quantity) }}</span></template>
          <template #cell-quantityAfter="{ row }">{{ formatQuantity(row.quantityAfter) }}</template>
          <template #cell-totalCost="{ row }">{{ formatMoney(row.totalCost, session.currency) }}</template>
        </UiDataTable>
        <UiPagination v-if="movements.data.value?.meta.total" v-model:page="mPage" :page-size="30" :total="movements.data.value.meta.total" />
      </template>
    </UiCard>
  </div>
</template>
<style scoped>
.tabs-wrap { padding: var(--space-2) var(--space-4) 0; }
.nowrap { white-space: nowrap; }
</style>
