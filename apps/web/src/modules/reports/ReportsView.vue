<script setup lang="ts">
import { computed, ref } from 'vue';
import { Download } from 'lucide-vue-next';
import { UiBarChart, UiButton, UiCard, UiDataTable, UiDatePicker, UiFilterPanel, UiPageHeader, UiSelect, UiTabs, formatDate, formatMoney, formatQuantity, type Column } from '@bms/ui';
import { addDays } from '@bms/shared';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, Location } from '@/app/types';

const session = useSession();
const today = new Intl.DateTimeFormat('en-CA', { timeZone: session.timezone }).format(new Date());
const tabs = computed(() => [
  ...(session.can('reports.sales') ? [{ key: 'summary', label: 'Sales summary' }, { key: 'products', label: 'Product sales' }, ...(session.hasFeature('pos_advanced.options') ? [{ key: 'options', label: 'Options sold' }] : []), { key: 'cashiers', label: 'Cashiers' }, { key: 'payments', label: 'Payment methods' }] : []),
  ...(session.can('reports.inventory') ? [{ key: 'inventory', label: 'Current inventory' }, { key: 'lowstock', label: 'Low stock' }, { key: 'categories', label: 'Categories' }] : []),
]);
const tab = ref(tabs.value[0]?.key ?? 'summary');
const from = ref<string | null>(addDays(today, -29));
const to = ref<string | null>(today);
const groupBy = ref<'day' | 'month'>('day');
const categoryId = ref<string | null>(null);
const locationId = ref<string | null>(null);
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));

const ENDPOINTS: Record<string, string> = {
  summary: '/reports/sales/summary', products: '/reports/sales/products', options: '/reports/sales/options', cashiers: '/reports/sales/cashiers', payments: '/reports/sales/payments',
  inventory: '/reports/inventory/current', lowstock: '/reports/inventory/current', categories: '/reports/categories',
};
const params = computed(() => ({ from: from.value, to: to.value, groupBy: groupBy.value, categoryId: categoryId.value, locationId: locationId.value, ...(tab.value === 'lowstock' ? { stock: 'low' } : {}) }));
const report = useApiQuery(computed(() => ['reports', tab.value, params.value]), () => api.get<{ data: Record<string, string | number | null>[] }>(ENDPOINTS[tab.value]!, params.value).then((r) => r.data), { keepPrevious: true });
const rows = computed(() => report.data.value ?? []);
const m = (v: unknown) => formatMoney(v as string, session.currency);
const q = (v: unknown) => formatQuantity(v as string);

const COLUMNS: Record<string, Column<Record<string, unknown>>[]> = {
  summary: [{ key: 'period', label: 'Period' }, { key: 'transactions', label: 'Sales', align: 'right' }, { key: 'gross_sales', label: 'Gross', align: 'right', hideBelow: 'md' }, { key: 'discounts', label: 'Discounts', align: 'right', hideBelow: 'md' }, { key: 'tax', label: 'Tax', align: 'right', hideBelow: 'lg' }, { key: 'refunds', label: 'Refunds', align: 'right' }, { key: 'net_sales', label: 'Net sales', align: 'right' }],
  products: [{ key: 'product_name', label: 'Product' }, { key: 'category_name', label: 'Category', hideBelow: 'md' }, { key: 'quantity_sold', label: 'Qty sold', align: 'right' }, { key: 'quantity_refunded', label: 'Refunded', align: 'right', hideBelow: 'sm' }, { key: 'discounts', label: 'Discounts', align: 'right', hideBelow: 'md' }, { key: 'total_sales', label: 'Sales', align: 'right' }],
  options: [{ key: 'group_name', label: 'Group' }, { key: 'option_name', label: 'Option' }, { key: 'quantity_sold', label: 'Times chosen', align: 'right' }, { key: 'transactions', label: 'Sales', align: 'right', hideBelow: 'sm' }, { key: 'amount_added', label: 'Added to prices', align: 'right' }],
  cashiers: [{ key: 'cashier_name', label: 'Cashier' }, { key: 'transactions', label: 'Sales', align: 'right' }, { key: 'voided', label: 'Voided', align: 'right' }, { key: 'discounts', label: 'Discounts', align: 'right', hideBelow: 'sm' }, { key: 'refunds', label: 'Refunds', align: 'right', hideBelow: 'sm' }, { key: 'tips', label: 'Tips', align: 'right', hideBelow: 'md' }, { key: 'total_sales', label: 'Total', align: 'right' }],
  payments: [{ key: 'method', label: 'Method' }, { key: 'currency', label: 'Currency' }, { key: 'count', label: 'Payments', align: 'right' }, { key: 'tendered', label: 'Tendered', align: 'right' }, { key: 'applied', label: 'Applied to sales', align: 'right' }],
  inventory: [{ key: 'name', label: 'Product' }, { key: 'category', label: 'Category', hideBelow: 'md' }, { key: 'on_hand', label: 'On hand', align: 'right' }, { key: 'min_stock', label: 'Minimum', align: 'right', hideBelow: 'sm' }, { key: 'selling_price', label: 'Price', align: 'right', hideBelow: 'md' }, { key: 'status', label: 'Status' }],
  categories: [{ key: 'path', label: 'Category' }, { key: 'active_products', label: 'Active products', align: 'right' }, { key: 'active', label: 'Status' }],
};
const columns = computed(() => {
  const base = COLUMNS[tab.value === 'lowstock' ? 'inventory' : tab.value]!;
  if ((tab.value === 'inventory' || tab.value === 'lowstock') && rows.value[0] && 'stock_value' in rows.value[0]) return [...base.slice(0, -1), { key: 'stock_value', label: 'Value', align: 'right' as const }, base[base.length - 1]!];
  return base;
});
const MONEY = new Set(['tips', 'amount_added', 'gross_sales', 'discounts', 'tax', 'refunds', 'net_sales', 'total_sales', 'tendered', 'applied', 'selling_price', 'stock_value', 'total_sales']);
const QTY = new Set(['quantity_sold', 'quantity_refunded', 'on_hand', 'min_stock']);
const fmt = (key: string, v: unknown, row: Record<string, unknown>) => (v === null || v === undefined ? '—' : MONEY.has(key) ? formatMoney(v as string, key === 'tendered' ? (row.currency as string) : session.currency) : QTY.has(key) ? q(v) : key === 'active' ? (v ? 'Active' : 'Inactive') : key === 'period' && String(v).length === 10 ? formatDate(String(v)) : String(v));
const usesDates = computed(() => ['summary', 'products', 'options', 'cashiers', 'payments'].includes(tab.value));
const totals = computed(() => {
  if (tab.value !== 'summary') return null;
  const sum = (k: string) => rows.value.reduce((s, r) => s + Number(r[k] ?? 0), 0);
  return { transactions: sum('transactions'), net: sum('net_sales'), refunds: sum('refunds'), discounts: sum('discounts') };
});
const chart = computed(() => rows.value.map((r) => ({ label: groupBy.value === 'day' ? formatDate(String(r.period)).replace(/, \d{4}$/, '') : String(r.period), value: Number(r.net_sales), tooltip: m(r.net_sales), sublabel: `${r.period} · ${r.transactions} sales` })));
</script>
<template>
  <div class="page">
    <UiPageHeader title="Reports" description="Operational sales and stock reports. Amounts are sales totals, not accounting profit.">
      <template #actions><UiButton :icon="Download" @click="api.download(ENDPOINTS[tab]!, { ...params, format: 'csv' }, `${tab}-${from ?? ''}-${to ?? ''}.csv`)">Export CSV</UiButton></template>
    </UiPageHeader>
    <UiCard flush :padded="false">
      <div class="tabs-wrap"><UiTabs v-model="tab" :tabs="tabs" /></div>
      <UiFilterPanel :active-count="[categoryId, locationId].filter(Boolean).length" @clear="categoryId = locationId = null">
        <template v-if="usesDates" #search>
          <div class="range"><UiDatePicker v-model="from" aria-label="From" /><span class="muted">to</span><UiDatePicker v-model="to" :max="today" aria-label="To" /></div>
        </template>
        <UiSelect v-if="tab === 'summary'" v-model="groupBy" :options="[{ value: 'day', label: 'Daily' }, { value: 'month', label: 'Monthly' }]" aria-label="Group by" />
        <UiSelect v-if="['products', 'inventory', 'lowstock'].includes(tab)" v-model="categoryId" :options="(categories.data.value ?? []).map((c) => ({ value: c.id, label: c.name }))" placeholder="All categories" aria-label="Category" />
        <UiSelect v-if="(locations.data.value?.length ?? 0) > 1 && tab !== 'categories'" v-model="locationId" :options="(locations.data.value ?? []).map((l) => ({ value: l.id, label: l.name }))" placeholder="All locations" aria-label="Location" />
      </UiFilterPanel>
      <div v-if="totals" class="summary">
        <div><span class="muted">Net sales</span><strong>{{ m(totals.net) }}</strong></div>
        <div><span class="muted">Transactions</span><strong>{{ totals.transactions }}</strong></div>
        <div><span class="muted">Refunds</span><strong>{{ m(totals.refunds) }}</strong></div>
        <div><span class="muted">Discounts</span><strong>{{ m(totals.discounts) }}</strong></div>
      </div>
      <div v-if="tab === 'summary' && rows.length > 1" class="chart"><UiBarChart :data="chart" :format="(n) => formatMoney(n, session.currency, { compact: true })" label="Net sales by period" /></div>
      <UiDataTable :columns="columns" :rows="rows" :loading="report.isFetching.value" :row-key="(r) => String(r.product_id ?? r.cashier_id ?? r.period ?? r.sku ?? r.id ?? (r.option_name ? `${r.group_name}-${r.option_name}` : `${r.method}-${r.currency}`))" empty-title="No data for this selection">
        <template v-for="c in columns" :key="c.key" #[`cell-${c.key}`]="{ row, value }">{{ fmt(c.key, value, row) }}</template>
      </UiDataTable>
    </UiCard>
  </div>
</template>
<style scoped>
.tabs-wrap { padding: var(--space-2) var(--space-4) 0; }
.range { display: flex; align-items: center; gap: var(--space-2); }
.range :deep(.ui-control) { height: var(--control-h-sm); }
.summary { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); border-bottom: 1px solid var(--border); }
.summary div { display: flex; flex-direction: column; padding: var(--space-4) var(--space-5); border-right: 1px solid var(--border); }
.summary div:last-child { border-right: 0; }
.summary strong { font-size: var(--text-lg); }
.chart { padding: var(--space-5) var(--space-5) var(--space-3); border-bottom: 1px solid var(--border); }
@media (max-width: 720px) { .summary { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
</style>
