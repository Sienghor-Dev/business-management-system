<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { Download, FolderPlus, Gift, Plus, Send, Sparkles, Upload, Users, UsersRound } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiEmptyState, UiFilterPanel, UiFormField, UiModal, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, formatDate, formatMoney, useToast } from '@bms/ui';
import { api, errorMessage, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useQueryClient } from '@tanstack/vue-query';
import { useSession } from '@/app/session';
import type { Customer, CustomerGroup, CustomerListItem } from '@/app/types';
import GroupsDrawer from './GroupsDrawer.vue';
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
const groupId = ref<string | null>(null);
const telegram = ref<'linked' | 'not_linked' | null>(null);
const page = ref(1);
watch([search, tag, sort, status, groupId, telegram], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, tag: tag.value, sort: sort.value, status: status.value, groupId: groupId.value, telegram: telegram.value }));
const messaging = computed(() => session.hasFeature('crm.messaging'));
const groupsOn = computed(() => session.hasFeature('crm.groups'));
const groups = useApiQuery(['customer-groups'], () => api.get<{ data: CustomerGroup[] }>('/customer-groups').then((r) => r.data), { enabled: () => groupsOn.value });
const groupsOpen = ref(false);
// Many at once: the customers shown (this page) go into a group.
const toast = useToast();
const qc = useQueryClient();
const bulkOpen = ref(false);
const bulkGroup = ref<string | null>(null);
const bulkSaving = ref(false);
async function addShown() {
  const ids = (list.data.value?.data ?? []).map((c) => c.id);
  if (!bulkGroup.value || !ids.length) return;
  bulkSaving.value = true;
  try {
    const r = (await api.post<{ data: { added: number } }>(`/customer-groups/${bulkGroup.value}/members`, { customerIds: ids })).data;
    toast.success(`${r.added} customer${r.added === 1 ? '' : 's'} added`, r.added < ids.length ? 'The others were already in the group.' : undefined);
    bulkOpen.value = false;
    qc.invalidateQueries({ queryKey: [session.organizationId, 'customer-groups'] });
  } catch (e) {
    toast.error('Not added', errorMessage(e));
  } finally {
    bulkSaving.value = false;
  }
}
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
        <UiButton v-if="groupsOn" :icon="UsersRound" @click="groupsOpen = true">Groups</UiButton>
        <UiPermissionGate v-if="messaging" :permission="['customers.message']"><UiButton :icon="Send" @click="router.push('/customers/telegram')">Telegram</UiButton></UiPermissionGate>
        <UiPermissionGate v-if="loyalty" permission="loyalty.manage"><UiButton :icon="Gift" @click="loyaltyOpen = true">Loyalty rules</UiButton></UiPermissionGate>
        <UiPermissionGate :permission="['customers.create', 'customers.manage']"><UiButton variant="primary" :icon="Plus" @click="formOpen = true">New customer</UiButton></UiPermissionGate>
      </template>
    </UiPageHeader>

    <RouterLink v-if="!loyalty && session.can(['subscription.view', 'subscription.manage'])" to="/settings/subscription" class="upsell">
      <span class="upsell__icon"><Sparkles /></span>
      <span><strong>Bring regulars back with loyalty points</strong><span class="muted"> — customers earn points on every purchase and spend them at the till. Included in the Pro plan, free 14-day trial.</span></span>
    </RouterLink>

    <UiCard flush :padded="false">
      <UiFilterPanel :active-count="[tag, groupId, telegram, sort !== 'name', status !== 'active'].filter(Boolean).length" @clear="tag = null; groupId = null; telegram = null; sort = 'name'; status = 'active'">
        <template #search><UiSearchInput v-model="search" placeholder="Name, phone or email" /></template>
        <UiSelect v-if="tags.data.value?.length" v-model="tag" :options="tags.data.value.map((t) => ({ value: t.tag, label: `${t.tag} (${t.count})` }))" placeholder="All tags" aria-label="Tag" />
        <UiSelect v-if="groupsOn && groups.data.value?.length" v-model="groupId" :options="groups.data.value.map((g) => ({ value: g.id, label: `${g.name} (${g.memberCount})` }))" placeholder="All groups" aria-label="Group" />
        <UiSelect v-if="messaging" v-model="telegram" :options="[{ value: 'linked', label: 'On Telegram' }, { value: 'not_linked', label: 'Not on Telegram' }]" placeholder="Telegram: any" aria-label="Telegram" />
        <UiSelect v-model="sort" :options="[{ value: 'name', label: 'By name' }, { value: 'recent', label: 'Recent visits' }, { value: 'spent', label: 'Top spenders' }]" aria-label="Sort" />
        <UiSelect v-model="status" :options="[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }, { value: 'all', label: 'All' }]" aria-label="Status" />
      </UiFilterPanel>
      <UiDataTable :columns="columns" :rows="list.data.value?.data" :loading="list.isFetching.value" clickable stack-on-phone @row-click="(c) => router.push(`/customers/${c.id}`)">
        <template #cell-name="{ row }">
          <span class="cell-title">{{ row.name }}</span> <Send v-if="row.telegramLinked" class="tg" aria-label="On Telegram" /> <UiStatusBadge v-if="!row.active" status="inactive" />
          <div class="cell-sub">{{ [row.phone, ...row.tags].filter(Boolean).join(' · ') || row.email || '—' }}</div>
        </template>
        <template #cell-visits="{ row }"><span class="tabular">{{ row.visits }}</span></template>
        <template #cell-totalSpent="{ row }"><span class="tabular" :class="{ subtle: !Number(row.totalSpent) }">{{ formatMoney(row.totalSpent, session.currency) }}</span></template>
        <template #cell-lastVisit="{ row }"><span :class="{ subtle: !row.lastVisit }">{{ row.lastVisit ? formatDate(row.lastVisit) : 'Never' }}</span></template>
        <template #cell-loyaltyPoints="{ row }"><span class="tabular" :class="{ 'num-neg': row.loyaltyPoints < 0, subtle: !row.loyaltyPoints }">{{ row.loyaltyPoints.toLocaleString() }}</span></template>
        <template #cell-balanceDue="{ row }"><span class="tabular" :class="{ subtle: !Number(row.balanceDue) }">{{ formatMoney(row.balanceDue, session.currency) }}</span></template>
        <template #empty>
          <UiEmptyState :icon="Users" :title="search || tag || groupId || telegram ? 'No matching customers' : 'No customers yet'" :description="search || tag || groupId || telegram ? 'Try another name, phone number, tag or group.' : 'Add customers here or at the till to see what they buy and how often they come back.'" />
        </template>
      </UiDataTable>
      <UiPagination v-if="list.data.value?.meta.total" v-model:page="page" :page-size="25" :total="list.data.value.meta.total" />
    </UiCard>
    <UiPermissionGate permission="customers.manage">
      <div v-if="groupsOn && groups.data.value?.length && list.data.value?.data.length" class="bulk"><UiButton size="sm" variant="ghost" :icon="FolderPlus" @click="bulkGroup = null; bulkOpen = true">{{ list.data.value.data.length === 1 ? 'Add this customer to a group' : `Add the ${list.data.value.data.length} customers shown to a group` }}</UiButton></div>
    </UiPermissionGate>
    <GroupsDrawer v-if="groupsOn" v-model:open="groupsOpen" @show="(g) => (groupId = g.id)" />
    <UiModal v-model:open="bulkOpen" title="Add to a group" :description="`The ${list.data.value?.data.length ?? 0} customers shown on this page.`" size="sm">
      <UiFormField label="Group"><template #default="{ id }"><UiSelect :id="id" v-model="bulkGroup" :options="(groups.data.value ?? []).map((g) => ({ value: g.id, label: g.name }))" placeholder="Choose a group" /></template></UiFormField>
      <template #footer><UiButton @click="bulkOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!bulkGroup" :loading="bulkSaving" @click="addShown">Add</UiButton></template>
    </UiModal>

    <CustomerFormDrawer v-model:open="formOpen" @saved="onCreated" />
    <ImportCustomersModal v-model:open="importOpen" />
    <LoyaltySettingsDrawer v-if="loyalty" v-model:open="loyaltyOpen" />
  </div>
</template>
<style scoped>
.tg { width: 14px; height: 14px; color: var(--info-text, var(--primary-text)); vertical-align: -2px; }
.bulk { display: flex; justify-content: flex-end; }
.upsell { display: flex; align-items: center; gap: var(--space-3); margin-bottom: var(--space-4); padding: var(--space-3) var(--space-4); border-radius: var(--radius-lg); background: var(--accent-soft, var(--primary-soft)); color: var(--text); text-decoration: none !important; box-shadow: inset 0 0 0 1px var(--primary-soft-border); transition: transform var(--duration-fast) var(--ease-out); }
@media (hover: hover) { .upsell:hover { transform: translateY(-1px); } }
.upsell__icon { display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border-radius: var(--radius-md); background: var(--primary); color: var(--on-primary); }
.upsell__icon svg { width: 16px; height: 16px; }
</style>
