<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Download, Receipt, ShoppingCart } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiDatePicker, UiEmptyState, UiFilterPanel, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, formatDate, formatMoney, formatTime } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Member, SaleSummary } from '@/app/types';

const router = useRouter();
const session = useSession();
const search = ref('');
const status = ref<'all' | 'completed' | 'voided'>('all');
const from = ref<string | null>(null);
const to = ref<string | null>(null);
const cashierId = ref<string | null>(null);
const page = ref(1);
watch([search, status, from, to, cashierId], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, status: status.value, from: from.value, to: to.value, cashierId: cashierId.value }));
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
      <UiFilterPanel :active-count="[status !== 'all', from, to, cashierId].filter(Boolean).length" @clear="status = 'all'; from = to = cashierId = null">
        <template #search><UiSearchInput v-model="search" placeholder="Sale number or customer" /></template>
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
        <template #cell-saleNo="{ row }"><span class="cell-title mono">{{ row.saleNo }}</span><div class="cell-sub">{{ row.lineCount }} item line{{ row.lineCount === 1 ? '' : 's' }}{{ row.customerName ? ` · ${row.customerName}` : '' }}</div></template>
        <template #cell-completedAt="{ row }">{{ formatDate(row.businessDate) }}<div class="cell-sub">{{ formatTime(row.completedAt, session.timezone) }}</div></template>
        <template #cell-methods="{ row }"><span class="muted">{{ row.methods.map((m: string) => methodLabel[m] ?? m).join(', ') }}</span></template>
        <template #cell-total="{ row }">
          <span :class="{ strike: row.status === 'voided' }">{{ formatMoney(row.total, row.currency) }}</span>
          <div v-if="Number(row.refundedTotal)" class="cell-sub num-neg">−{{ formatMoney(row.refundedTotal, row.currency) }} refunded</div>
        </template>
        <template #cell-status="{ row }"><UiStatusBadge :status="Number(row.refundedTotal) && row.status === 'completed' ? 'partial' : row.status" :label="Number(row.refundedTotal) && row.status === 'completed' ? 'Refunded' : undefined" /></template>
        <template #empty><UiEmptyState :icon="Receipt" title="No sales found" description="Completed sales appear here with their receipts." /></template>
      </UiDataTable>
      <UiPagination v-if="sales.data.value?.meta.total" v-model:page="page" :page-size="25" :total="sales.data.value.meta.total" />
    </UiCard>
  </div>
</template>
<style scoped>
.strike { text-decoration: line-through; color: var(--text-subtle); }
</style>
