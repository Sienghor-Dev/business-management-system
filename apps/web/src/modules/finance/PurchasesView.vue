<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Plus, Truck } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiDatePicker, UiEmptyState, UiFilterPanel, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, UiTabs, formatDate, formatMoney } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useSuppliers, type Supplier } from '@/app/finance';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import SupplierDrawer from './SupplierDrawer.vue';

interface PurchaseRow { id: string; purchaseNo: string; supplierInvoiceNo: string | null; purchaseDate: string; dueDate: string | null; status: string; receiptStatus: string; paymentStatus: string; currency: string; total: string; balanceDue: string; supplierName: string }
const router = useRouter();
const session = useSession();
const tab = ref(session.can('purchases.view') ? 'purchases' : 'suppliers');
const search = ref('');
const status = ref<'all' | 'draft' | 'posted' | 'cancelled'>('all');
const paymentStatus = ref<string | null>(null);
const supplierId = ref<string | null>(null);
const from = ref<string | null>(null);
const to = ref<string | null>(null);
const page = ref(1);
watch([search, status, paymentStatus, supplierId, from, to], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, status: status.value, paymentStatus: paymentStatus.value, supplierId: supplierId.value, from: from.value, to: to.value }));
const purchases = useApiQuery(computed(() => ['finance', 'purchases', query.value]), () => api.get<Paged<PurchaseRow>>('/finance/purchases', query.value), { keepPrevious: true, enabled: () => tab.value === 'purchases' });
const suppliers = useSuppliers();
const supplierOpen = ref(false);
const editingSupplier = ref<Supplier | null>(null);
const editSupplier = (s?: Supplier) => { editingSupplier.value = s ?? null; supplierOpen.value = true; };
</script>
<template>
  <div class="page">
    <UiPageHeader title="Purchases" description="Supplier bills, goods receipts, returns and payments. Posting books inventory at landed cost and the payable.">
      <template #actions>
        <UiPermissionGate permission="suppliers.manage"><UiButton :icon="Plus" @click="editSupplier()">New supplier</UiButton></UiPermissionGate>
        <UiPermissionGate permission="purchases.manage"><RouterLink to="/finance/purchases/new" class="ui-btn ui-btn--primary"><Plus /> New purchase</RouterLink></UiPermissionGate>
      </template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[...(session.can('purchases.view') ? [{ key: 'purchases', label: 'Purchases' }] : []), { key: 'suppliers', label: 'Suppliers', count: suppliers.data.value?.length }]" class="mb" />
    <UiCard v-if="tab === 'purchases'" flush :padded="false">
      <UiFilterPanel :active-count="[status !== 'all', paymentStatus, supplierId, from, to].filter(Boolean).length" @clear="status = 'all'; paymentStatus = supplierId = from = to = null">
        <template #search><UiSearchInput v-model="search" placeholder="Purchase no., supplier invoice or supplier" /></template>
        <UiSelect v-model="status" :options="[{ value: 'all', label: 'All statuses' }, { value: 'draft', label: 'Draft' }, { value: 'posted', label: 'Posted' }, { value: 'cancelled', label: 'Cancelled' }]" aria-label="Status" />
        <UiSelect v-model="paymentStatus" :options="[{ value: 'unpaid', label: 'Unpaid' }, { value: 'partial', label: 'Partly paid' }, { value: 'paid', label: 'Paid' }]" placeholder="Any payment" aria-label="Payment" />
        <UiSelect v-model="supplierId" :options="suppliers.options.value" placeholder="All suppliers" aria-label="Supplier" />
        <UiDatePicker v-model="from" aria-label="From" /><UiDatePicker v-model="to" aria-label="To" />
      </UiFilterPanel>
      <UiDataTable :columns="[{ key: 'purchaseNo', label: 'Purchase' }, { key: 'supplierName', label: 'Supplier' }, { key: 'purchaseDate', label: 'Date', hideBelow: 'sm' }, { key: 'status', label: 'Status' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'balanceDue', label: 'Due', align: 'right', hideBelow: 'md' }]" :rows="purchases.data.value?.data" :loading="purchases.isFetching.value" clickable @row-click="(p) => router.push(`/finance/purchases/${p.id}`)">
        <template #cell-purchaseNo="{ row }"><span class="mono cell-title">{{ row.purchaseNo }}</span><div v-if="row.supplierInvoiceNo" class="cell-sub">Inv. {{ row.supplierInvoiceNo }}</div></template>
        <template #cell-purchaseDate="{ row }">{{ formatDate(row.purchaseDate) }}<div v-if="row.dueDate" class="cell-sub">Due {{ formatDate(row.dueDate) }}</div></template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /> <UiStatusBadge v-if="row.status === 'posted'" :status="row.paymentStatus" /> <UiStatusBadge v-if="row.status === 'posted' && row.receiptStatus !== 'received'" :status="row.receiptStatus" :label="row.receiptStatus === 'partial' ? 'Part received' : 'Not received'" /></template>
        <template #cell-total="{ row }">{{ formatMoney(row.total, row.currency) }}</template>
        <template #cell-balanceDue="{ row }"><span :class="{ subtle: Number(row.balanceDue) === 0 }">{{ formatMoney(row.balanceDue, row.currency) }}</span></template>
        <template #empty><UiEmptyState :icon="Truck" title="No purchases yet" description="Record supplier bills to stock goods at cost and track what you owe." /></template>
      </UiDataTable>
      <UiPagination v-if="purchases.data.value?.meta.total" v-model:page="page" :page-size="25" :total="purchases.data.value.meta.total" />
    </UiCard>
    <UiCard v-else flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Supplier' }, { key: 'phone', label: 'Contact', hideBelow: 'sm' }, { key: 'paymentTermsDays', label: 'Terms', align: 'right', hideBelow: 'md' }, { key: 'balanceDue', label: 'Owed', align: 'right' }]" :rows="suppliers.data.value" :loading="suppliers.isLoading.value" :clickable="session.can('suppliers.manage')" empty-title="No suppliers yet" @row-click="editSupplier">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span> <UiStatusBadge v-if="!row.active" status="inactive" /><div class="cell-sub">{{ row.taxId ?? '' }}</div></template>
        <template #cell-phone="{ row }">{{ row.contactName ?? '' }}<div class="cell-sub">{{ row.phone }}</div></template>
        <template #cell-paymentTermsDays="{ row }">{{ row.paymentTermsDays }} days</template>
        <template #cell-balanceDue="{ row }"><span :class="{ subtle: Number(row.balanceDue) === 0 }">{{ formatMoney(row.balanceDue, session.currency) }}</span><div v-if="row.openBills" class="cell-sub">{{ row.openBills }} open</div></template>
      </UiDataTable>
    </UiCard>
    <SupplierDrawer v-model:open="supplierOpen" :supplier="editingSupplier" />
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
</style>
