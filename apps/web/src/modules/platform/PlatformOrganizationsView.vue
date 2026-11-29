<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { UiCard, UiDataTable, UiPageHeader, UiSearchInput, UiStatusBadge, formatDate } from '@bms/ui';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';

interface Org { id: string; name: string; slug: string; status: string; createdAt: string; members: number; baseCurrency: string; subscriptions: { id: string; status: string; planName: string; planCode: string }[] }
const router = useRouter();
const search = ref('');
const orgs = useApiQuery(computed(() => ['platform', 'orgs', search.value]), () => api.get<{ data: Org[] }>('/platform/organizations', { search: search.value }).then((r) => r.data), { keepPrevious: true });
</script>
<template>
  <div class="page">
    <UiPageHeader title="Businesses" description="Every tenant on the platform, with their subscriptions." />
    <UiCard flush :padded="false">
      <div class="pad"><UiSearchInput v-model="search" placeholder="Search businesses" /></div>
      <UiDataTable :columns="[{ key: 'name', label: 'Business' }, { key: 'subscriptions', label: 'Plans' }, { key: 'members', label: 'Users', align: 'right', hideBelow: 'sm' }, { key: 'createdAt', label: 'Joined', hideBelow: 'md' }, { key: 'status', label: 'Status' }]" :rows="orgs.data.value" :loading="orgs.isFetching.value" clickable @row-click="(o) => router.push(`/platform/organizations/${o.id}`)">
        <template #cell-name="{ row }"><div class="cell-title">{{ row.name }}</div><div class="cell-sub mono">{{ row.slug }} · {{ row.baseCurrency }}</div></template>
        <template #cell-subscriptions="{ row }"><span v-for="s in row.subscriptions.filter((x: { status: string }) => x.status !== 'expired')" :key="s.id" class="sub">{{ s.planName.split(' — ')[0] }} <UiStatusBadge :status="s.status" :dot="false" /></span></template>
        <template #cell-createdAt="{ row }">{{ formatDate(row.createdAt) }}</template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /></template>
      </UiDataTable>
    </UiCard>
  </div>
</template>
<style scoped>
.pad { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); max-width: 440px; }
.sub { display: inline-flex; align-items: center; gap: 4px; margin-right: 10px; font-size: var(--text-sm); }
</style>
