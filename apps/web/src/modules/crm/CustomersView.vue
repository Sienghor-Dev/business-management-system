<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Download, Gift, Plus, Sparkles, Upload, Users } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiEmptyState, UiFilterPanel, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, formatDate, formatMoney } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Customer, CustomerListItem } from '@/app/types';
import CustomerFormDrawer from './CustomerFormDrawer.vue';
import ImportCustomersModal from './ImportCustomersModal.vue';
import LoyaltySettingsDrawer from './LoyaltySettingsDrawer.vue';

const router = useRouter();
const session = useSession();
const loyalty = computed(() => session.hasFeature('crm.loyalty'));
const credit = computed(() => session.hasFeature('finance.receivables'));

const search = ref('');
const tag = ref<string | null>(null);
const sort = ref<'name' | 'recent' | 'spent'>('name');
const status = ref<'active' | 'inactive' | 'all'>('active');
const page = ref(1);
watch([search, tag, sort, status], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, tag: tag.value, sort: sort.value, status: status.value }));
const list = useApiQuery(computed(() => ['customers', query.value]), () => api.get<Paged<CustomerListItem>>('/customers', query.value), { keepPrevious: true });
const tags = useApiQuery(['customers', 'tags'], () => api.get<{ data: { tag: string; count: number }[] }>('/customers/tags').then((r) => r.data));

const columns = computed(() => [
  { key: 'name', label: 'Customer' },
  { key: 'visits', label: 'Visits', align: 'right' as const, hideBelow: 'sm' as const },
  { key: 'totalSpent', label: 'Spent', align: 'right' as const },
  { key: 'lastVisit', label: 'Last visit', hideBelow: 'md' as const },
  ...(loyalty.value ? [{ key: 'loyaltyPoints', label: 'Points', align: 'right' as const, hideBelow: 'sm' as const }] : []),
  ...(credit.value ? [{ key: 'balanceDue', label: 'Owes', align: 'right' as const, hideBelow: 'md' as const }] : []),
]);

const formOpen = ref(false);
const importOpen = ref(false);
const loyaltyOpen = ref(false);
const onCreated = (c: Customer) => router.push(`/customers/${c.id}`);
</script>
<template>
  <div class="page">
    <UiPageHeader title="Customers" description="Who buys from you, what they buy and how often.">
      <template #actions>
        <UiButton :icon="Download" @click="api.download('/customers/export', {}, 'customers.csv')">Export</UiButton>
        <UiPermissionGate permission="customers.manage"><UiButton :icon="Upload" @click="importOpen = true">Import</UiButton></UiPermissionGate>
        <UiPermissionGate v-if="loyalty" permission="loyalty.manage"><UiButton :icon="Gift" @click="loyaltyOpen = true">Loyalty rules</UiButton></UiPermissionGate>
        <UiPermissionGate :permission="['customers.create', 'customers.manage']"><UiButton variant="primary" :icon="Plus" @click="formOpen = true">New customer</UiButton></UiPermissionGate>
      </template>
    </UiPageHeader>

    <RouterLink v-if="!loyalty && session.can(['subscription.view', 'subscription.manage'])" to="/settings/subscription" class="upsell">
      <span class="upsell__icon"><Sparkles /></span>
      <span><strong>Bring regulars back with loyalty points</strong><span class="muted"> — customers earn points on every purchase and spend them at the till. CRM &amp; Loyalty add-on, free 14-day trial.</span></span>
    </RouterLink>

    <UiCard flush :padded="false">
      <UiFilterPanel :active-count="[tag, sort !== 'name', status !== 'active'].filter(Boolean).length" @clear="tag = null; sort = 'name'; status = 'active'">
        <template #search><UiSearchInput v-model="search" placeholder="Name, phone or email" /></template>
        <UiSelect v-if="tags.data.value?.length" v-model="tag" :options="tags.data.value.map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` }))" placeholder="All tags" aria-label="Tag" />
        <UiSelect v-model="sort" :options="[{ value: 'name', label: 'By name' }, { value: 'recent', label: 'Recent visits' }, { value: 'spent', label: 'Top spenders' }]" aria-label="Sort" />
        <UiSelect v-model="status" :options="[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All' }]" aria-label="Status" />
      </UiFilterPanel>
      <UiDataTable :columns="columns" :rows="list.data.value?.data" :loading="list.isFetching.value" clickable stack-on-phone @row-click="(c) => router.push(`/customers/${c.id}`)">
        <template #cell-name="{ row }">
          <span class="cell-title">{{ row.name }}</span> <UiStatusBadge v-if="!row.active" status="inactive" />
          <div class="cell-sub">{{ [row.phone, ...row.tags].filter(Boolean).join(' · ') || row.email || '—' }}</div>
        </template>
        <template #cell-visits="{ row }"><span class="tabular">{{ row.visits }}</span></template>
        <template #cell-totalSpent="{ row }"><span class="tabular" :class="{ subtle: !Number(row.totalSpent) }">{{ formatMoney(row.totalSpent, session.currency) }}</span></template>
        <template #cell-lastVisit="{ row }"><span :class="{ subtle: !row.lastVisit }">{{ row.lastVisit ? formatDate(row.lastVisit) : 'Never' }}</span></template>
        <template #cell-loyaltyPoints="{ row }"><span class="tabular" :class="{ 'num-neg': row.loyaltyPoints < 0, subtle: !row.loyaltyPoints }">{{ row.loyaltyPoints.toLocaleString() }}</span></template>
        <template #cell-balanceDue="{ row }"><span class="tabular" :class="{ subtle: !Number(row.balanceDue) }">{{ formatMoney(row.balanceDue, session.currency) }}</span></template>
        <template #empty>
          <UiEmptyState :icon="Users" :title="search || tag ? 'No matching customers' : 'No customers yet'" :description="search || tag ? 'Try another name, phone number or tag.' : 'Add customers here or at the till to see what they buy and how often they come back.'" />
        </template>
      </UiDataTable>
      <UiPagination v-if="list.data.value?.meta.total" v-model:page="page" :page-size="25" :total="list.data.value.meta.total" />
    </UiCard>

    <CustomerFormDrawer v-model:open="formOpen" @saved="onCreated" />
    <ImportCustomersModal v-model:open="importOpen" />
    <LoyaltySettingsDrawer v-if="loyalty" v-model:open="loyaltyOpen" />
  </div>
</template>
<style scoped>
.upsell { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius-lg); background: var(--accent-soft, var(--primary-soft)); color: var(--text); text-decoration: none !important; box-shadow: inset 0 0 0 1px var(--primary-soft-border); transition: transform var(--duration-fast) var(--ease-out); }
@media (hover: hover) { .upsell:hover { transform: translateY(-1px); } }
.upsell__icon { display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border-radius: var(--radius-md); background: var(--primary); color: var(--on-primary); }
.upsell__icon svg { width: 16px; height: 16px; }
</style>
