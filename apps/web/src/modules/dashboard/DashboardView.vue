<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, Boxes, PackageX, Plus, Receipt, ShoppingCart, Tags, TrendingUp, Truck, ClipboardCheck } from 'lucide-vue-next';
import { UiBarChart, UiCard, UiDataTable, UiEmptyState, UiMetricCard, UiPageHeader, UiPermissionGate, UiStatusBadge, formatDate, formatMoney, formatQuantity, formatTime, formatRelative } from '@bms/ui';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Movement, SaleSummary } from '@/app/types';
import UncostedStockAlert from '@/modules/finance/UncostedStockAlert.vue';

interface Dashboard {
  date: string;
  inventory?: { products: number; totalQuantity: string; totalValue?: string; lowStock: number; outOfStock: number };
  categories?: number;
  lowStockItems?: { id: string; name: string; sku: string; on_hand: string; min_stock: string }[];
  recentMovements?: Movement[];
  todaySales?: { transactions: number; netSales: string };
  recentSales?: SaleSummary[];
  salesTrend?: { date: string; net_sales: string; transactions: number }[];
}
const session = useSession();
const q = useApiQuery(['dashboard'], () => api.get<{ data: Dashboard }>('/dashboard').then((r) => r.data), { refetchInterval: 60_000 });
const d = computed(() => q.data.value);
const money = (n: number) => formatMoney(n, session.currency, { compact: n >= 100000 });
const trend = computed(() =>
  (d.value?.salesTrend ?? []).map((t) => ({
    label: formatDate(t.date).replace(/, \d{4}$/, ''),
    value: Number(t.net_sales),
    tooltip: formatMoney(t.net_sales, session.currency),
    sublabel: `${formatDate(t.date)} · ${t.transactions} sale${t.transactions === 1 ? '' : 's'}`,
  })),
);
const greeting = computed(() => {
  const h = Number(new Intl.DateTimeFormat('en-US', { hour: 'numeric', hourCycle: 'h23', timeZone: session.timezone }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening';
});
const movementLabel: Record<string, string> = { sale: 'Sale', receipt: 'Received', opening: 'Opening stock', issue: 'Issued', adjustment_in: 'Adjusted +', adjustment_out: 'Adjusted −', count_adjustment: 'Count', damage: 'Damaged', loss: 'Lost', sale_void: 'Void', sale_return: 'Return', transfer_in: 'Transfer in', transfer_out: 'Transfer out', purchase_receipt: 'Purchase', purchase_return: 'Purchase return' };
</script>

<template>
  <div class="page">
    <UiPageHeader :title="`${greeting}, ${session.user?.name?.split(' ')[0] ?? ''}`" :description="`Here's what's happening at ${session.organization?.name} today.`">
      <template #actions>
        <UiPermissionGate permission="stock.receive"><RouterLink to="/inventory/operations/new?type=receipt" class="ui-btn"><Truck /> Receive stock</RouterLink></UiPermissionGate>
        <UiPermissionGate permission="products.create"><RouterLink to="/products?new=1" class="ui-btn"><Plus /> Add product</RouterLink></UiPermissionGate>
        <UiPermissionGate permission="sales.create"><RouterLink to="/pos" class="ui-btn ui-btn--primary"><ShoppingCart /> New sale</RouterLink></UiPermissionGate>
      </template>
    </UiPageHeader>
    <UncostedStockAlert />

    <section class="metrics">
      <UiMetricCard v-if="!d || d.todaySales" label="Today's sales" :value="Number(d?.todaySales?.netSales ?? 0)" :format="money" :icon="TrendingUp" :loading="q.isLoading.value" hint="Net of refunds" to="/sales" />
      <UiMetricCard v-if="!d || d.todaySales" label="Transactions" :value="d?.todaySales?.transactions ?? 0" :icon="Receipt" tone="info" :loading="q.isLoading.value" hint="Completed today" />
      <UiMetricCard v-if="!d || d.inventory" label="Products" :value="d?.inventory?.products ?? 0" :icon="Boxes" tone="neutral" :loading="q.isLoading.value" :hint="`${formatQuantity(d?.inventory?.totalQuantity)} units in stock`" to="/products" />
      <UiMetricCard v-if="d?.categories !== undefined" label="Categories" :value="d?.categories ?? 0" :icon="Tags" tone="neutral" to="/categories" />
      <UiMetricCard v-if="!d || d.inventory" label="Low stock" :value="d?.inventory?.lowStock ?? 0" :icon="AlertTriangle" tone="warning" :loading="q.isLoading.value" hint="At or below minimum" to="/products?stock=low" />
      <UiMetricCard v-if="!d || d.inventory" label="Out of stock" :value="d?.inventory?.outOfStock ?? 0" :icon="PackageX" tone="danger" :loading="q.isLoading.value" hint="Needs restocking" to="/products?stock=out" />
    </section>

    <div class="split">
      <UiCard v-if="d?.salesTrend" title="Net sales — last 14 days" :description="`In ${session.currency}, net of refunds`">
        <UiBarChart :data="trend" :format="(n) => formatMoney(n, session.currency, { compact: true })" label="Net sales per day for the last 14 days" />
      </UiCard>
      <UiCard v-if="d?.lowStockItems" title="Needs attention" description="Low and out-of-stock products" flush>
        <ul v-if="d.lowStockItems.length" class="attention">
          <li v-for="p in d.lowStockItems" :key="p.id">
            <RouterLink :to="`/products/${p.id}`" class="attention__name">{{ p.name }}<span class="cell-sub mono">{{ p.sku }}</span></RouterLink>
            <UiStatusBadge :status="Number(p.on_hand) <= 0 ? 'out' : 'low'" :label="`${formatQuantity(p.on_hand)} left`" />
          </li>
        </ul>
        <UiEmptyState v-else :icon="ClipboardCheck" title="Stock levels look healthy" description="Set a minimum stock on products to get low-stock alerts." compact />
      </UiCard>
    </div>

    <div class="split second">
      <UiCard v-if="d?.recentSales" title="Recent sales" flush>
        <template #actions><RouterLink to="/sales" class="ui-btn ui-btn--sm ui-btn--ghost">View all</RouterLink></template>
        <UiDataTable
          :columns="[{ key: 'saleNo', label: 'Sale' }, { key: 'cashierName', label: 'Cashier', hideBelow: 'md' }, { key: 'completedAt', label: 'Time', hideBelow: 'sm' }, { key: 'total', label: 'Total', align: 'right' }]"
          :rows="d.recentSales"
          clickable
          dense
          empty-title="No sales yet"
          empty-description="Completed sales will appear here."
          @row-click="(r) => $router.push(`/sales/${r.id}`)"
        >
          <template #cell-saleNo="{ row }"><span class="cell-title mono">{{ row.saleNo }}</span> <UiStatusBadge v-if="row.status === 'voided'" status="voided" /></template>
          <template #cell-completedAt="{ row }"><span class="muted">{{ formatTime(row.completedAt, session.timezone) }} · {{ formatDate(row.businessDate) }}</span></template>
          <template #cell-total="{ row }">{{ formatMoney(row.total, row.currency) }}</template>
        </UiDataTable>
      </UiCard>
      <UiCard v-if="d?.recentMovements" title="Recent stock movements" flush>
        <template #actions><RouterLink to="/inventory?tab=movements" class="ui-btn ui-btn--sm ui-btn--ghost">View all</RouterLink></template>
        <ul v-if="d.recentMovements.length" class="moves">
          <li v-for="m in d.recentMovements" :key="m.id">
            <span class="moves__qty tabular" :class="Number(m.quantity) < 0 ? 'num-neg' : 'num-pos'">{{ Number(m.quantity) > 0 ? '+' : '' }}{{ formatQuantity(m.quantity) }}</span>
            <span class="moves__text"><span class="cell-title">{{ m.productName }}</span><span class="cell-sub">{{ movementLabel[m.type] ?? m.type }} · {{ m.referenceNo }} · {{ formatRelative(m.occurredAt) }}</span></span>
          </li>
        </ul>
        <UiEmptyState v-else title="No stock movements yet" description="Receive stock to get started." compact />
      </UiCard>
    </div>
  </div>
</template>

<style scoped>
.second { margin-top: var(--density-gap); }
.attention, .moves { list-style: none; margin: 0; padding: 0; }
.attention li, .moves li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: 10px var(--space-5); border-bottom: 1px solid var(--border); }
.attention li:last-child, .moves li:last-child { border-bottom: 0; }
.attention__name { display: flex; flex-direction: column; color: var(--text); font-weight: var(--weight-medium); min-width: 0; }
.moves li { justify-content: flex-start; }
.moves__qty { width: 56px; font-weight: var(--weight-semibold); text-align: right; flex-shrink: 0; }
.moves__text { display: flex; flex-direction: column; min-width: 0; }
</style>
