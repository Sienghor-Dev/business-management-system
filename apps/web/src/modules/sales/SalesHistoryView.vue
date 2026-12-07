<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Download, Package, Receipt, ShoppingCart, X } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiDatePicker, UiEmptyState, UiFilterPanel, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, formatDate, formatMoney, formatQuantity, formatTime } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import ProductPicker from '@/components/ProductPicker.vue';
import type { Member, Product, SaleSummary } from '@/app/types';

const router = useRouter();
const route = useRoute();
const session = useSession();
const search = ref('');
const status = ref<'all' | 'completed' | 'voided'>('all');
const from = ref<string | null>(null);
const to = ref<string | null>(null);
const cashierId = ref<string | null>(null);
/** The product filter lives in the URL, so a product's page can link to its sales and the view can be shared. */
const productId = computed(() => (typeof route.query.productId === 'string' ? route.query.productId : null));
const picked = ref<Pick<Product, 'id' | 'name' | 'sku'> | null>(null);
const productInfo = useApiQuery(computed(() => ['products', productId.value]), () => api.get<{ data: Product }>(`/products/${productId.value}`).then((r) => r.data), { enabled: () => !!productId.value && picked.value?.id !== productId.value && session.can('products.view') });
const product = computed(() => (picked.value?.id === productId.value ? picked.value : (productInfo.data.value ?? null)));
function setProduct(p: Product | null) {
  picked.value = p;
  router.replace({ query: { ...route.query, productId: p?.id } });
}
const page = ref(1);
watch([search, status, from, to, cashierId, productId], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, status: status.value, from: from.value, to: to.value, cashierId: cashierId.value, productId: productId.value }));
const sales = useApiQuery(computed(() => ['sales', query.value]), () => api.get<Paged<SaleSummary>>('/sales', query.value), { keepPrevious: true });
const members = useApiQuery(['users'], () => api.get<{ data: Member[] }>('/users').then((r) => r.data), { enabled: () => session.can('sales.view_all') && session.can('users.view') });
const methodLabel: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Transfer', qr: 'KHQR', credit: 'Credit', other: 'Other' };
</script>
<template>
  <div class="page">
    <UiPageHeader title="Sales" :description="session.can('sales.view_all') ? 'All completed and voided sales.' : 'Your sales.'">
      <template #actions>
        <UiPermissionGate permission="reports.sales"><UiButton :icon="Download" @click="api.download('/reports/sales/summary', { format: 'csv', from, to, cashierId }, 'sales-summary.csv')">Export summary</UiButton></UiPermissionGate>
        <UiPermissionGate permission="sales.create"><RouterLink to="/pos" class="ui-btn ui-btn--primary"><ShoppingCart /> New sale</RouterLink></UiPermissionGate>
      </template>
    </UiPageHeader>
    <UiCard flush :padded="false">
      <UiFilterPanel :active-count="[status !== 'all', from, to, cashierId, productId].filter(Boolean).length" @clear="status = 'all'; from = to = cashierId = null; setProduct(null)">
        <template #search><UiSearchInput v-model="search" placeholder="Sale number or customer" /></template>
        <span v-if="productId" class="product-chip">
          <Package aria-hidden="true" />
          <span class="product-chip__name">{{ product?.name ?? 'Product' }}</span>
          <button type="button" class="product-chip__clear" :aria-label="`Remove product filter ${product?.name ?? ''}`.trim()" @click="setProduct(null)"><X /></button>
        </span>
        <ProductPicker v-else-if="session.can('products.view')" class="product-filter" placeholder="Filter by product" any-status @select="setProduct" />
        <UiSelect v-model="status" :options="[{ value: 'all', label: 'All statuses' }, { value: 'completed', label: 'Completed' }, { value: 'voided', label: 'Voided' }]" aria-label="Status" />
        <UiSelect v-if="members.data.value" v-model="cashierId" :options="members.data.value.map((m) => ({ value: m.userId, label: m.name }))" placeholder="All cashiers" aria-label="Cashier" />
        <UiDatePicker v-model="from" aria-label="From date" />
        <UiDatePicker v-model="to" aria-label="To date" />
      </UiFilterPanel>
      <UiDataTable
        :columns="[{ key: 'saleNo', label: 'Sale' }, { key: 'completedAt', label: 'Date' }, { key: 'cashierName', label: 'Cashier', hideBelow: 'md' }, { key: 'methods', label: 'Payment', hideBelow: 'sm' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'status', label: 'Status', hideBelow: 'sm' }]"
        :rows="sales.data.value?.data"
        :loading="sales.isFetching.value"
        clickable
        @row-click="(s) => router.push(`/sales/${s.id}`)"
      >
        <template #cell-saleNo="{ row }"><span class="cell-title mono">{{ row.saleNo }}</span><div class="cell-sub"><template v-if="row.productQuantity">{{ formatQuantity(row.productQuantity) }} × {{ product?.name ?? 'product' }} of {{ row.lineCount }} line{{ row.lineCount === 1 ? '' : 's' }}</template><template v-else>{{ row.lineCount }} item line{{ row.lineCount === 1 ? '' : 's' }}</template>{{ row.customerName ? ` · ${row.customerName}` : '' }}<template v-if="row.soldOffline"> · <span class="offline-tag" :title="`Made offline as ${row.offlineRef}`">Offline</span></template></div></template>
        <template #cell-completedAt="{ row }">{{ formatDate(row.businessDate) }}<div class="cell-sub">{{ formatTime(row.completedAt, session.timezone) }}</div></template>
        <template #cell-methods="{ row }"><span class="muted">{{ row.methods.map((m: string) => methodLabel[m] ?? m).join(', ') }}</span></template>
        <template #cell-total="{ row }">
          <span :class="{ strike: row.status === 'voided' }">{{ formatMoney(row.total, row.currency) }}</span>
          <div v-if="Number(row.refundedTotal)" class="cell-sub num-neg">−{{ formatMoney(row.refundedTotal, row.currency) }} refunded</div>
        </template>
        <template #cell-status="{ row }"><UiStatusBadge :status="Number(row.refundedTotal) && row.status === 'completed' ? 'partial' : row.status" :label="Number(row.refundedTotal) && row.status === 'completed' ? 'Refunded' : undefined" /></template>
        <template #empty><UiEmptyState :icon="Receipt" title="No sales found" :description="productId ? `No sales include ${product?.name ?? 'this product'} with these filters.` : 'Completed sales appear here with their receipts.'" /></template>
      </UiDataTable>
      <UiPagination v-if="sales.data.value?.meta.total" v-model:page="page" :page-size="25" :total="sales.data.value.meta.total" />
    </UiCard>
  </div>
</template>
<style scoped>
.offline-tag { padding: 0 6px; border-radius: 99px; background: var(--warning-soft); color: var(--warning-text); font-weight: var(--weight-medium); }
.strike { text-decoration: line-through; color: var(--text-subtle); }
.product-filter { width: 220px; }
.product-filter :deep(.ui-control) { width: 100%; }
.product-chip { display: inline-flex; align-items: center; gap: 6px; height: var(--control-h-sm); max-width: 260px; padding: 0 4px 0 10px; border-radius: 99px; background: var(--primary-soft); color: var(--primary-text); box-shadow: inset 0 0 0 1px var(--primary-soft-border); font-weight: var(--weight-medium); animation: ui-pop var(--duration-normal) var(--ease-spring) backwards; }
.product-chip > svg { width: 14px; height: 14px; flex-shrink: 0; }
.product-chip__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.product-chip__clear { display: grid; place-items: center; width: 24px; height: 24px; border: 0; border-radius: 99px; background: none; color: inherit; cursor: pointer; }
.product-chip__clear svg { width: 14px; height: 14px; }
@media (hover: hover) { .product-chip__clear:hover { background: color-mix(in srgb, var(--primary) 14%, transparent); } }
@media (max-width: 720px) { .product-filter, .product-chip { flex: 1 1 100%; width: auto; max-width: none; } }
</style>
