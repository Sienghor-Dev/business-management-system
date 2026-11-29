<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Lock, Pencil, Plus } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiDrawer, UiFormField, UiPageHeader, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, UiTextarea, formatMoney } from '@bms/ui';
import { api } from '@/app/api';
import { ACCOUNT_TYPES, useAccounts, type Account } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import FinanceSettingsPanel from './FinanceSettingsPanel.vue';

const session = useSession();
const tab = ref('accounts');
const accounts = useAccounts();
const search = ref('');
const typeLabel = Object.fromEntries(ACCOUNT_TYPES.map((t) => [t.value, t.label]));
const tree = computed(() => {
  const list = accounts.data.value ?? [];
  const walk = (pid: string | null, depth: number): (Account & { depth: number })[] => list.filter((a) => a.parentId === pid).flatMap((a) => [{ ...a, depth }, ...walk(a.id, depth + 1)]);
  const all = walk(null, 0);
  const q = search.value.toLowerCase();
  return q ? all.filter((a) => `${a.code} ${a.name}`.toLowerCase().includes(q)) : all;
});

const open = ref(false);
const editing = ref<Account | null>(null);
const form = reactive({ code: '', name: '', accountType: 'expense', subtype: '', parentId: null as string | null, isPostable: true, description: '', active: true });
function edit(a?: Account) {
  editing.value = a ?? null;
  Object.assign(form, a ? { ...a, subtype: a.subtype ?? '', description: a.description ?? '' } : { code: '', name: '', accountType: 'expense', subtype: '', parentId: null, isPostable: true, description: '', active: true });
  open.value = true;
}
const headers = computed(() => (accounts.data.value ?? []).filter((a) => !a.isPostable && a.accountType === form.accountType && a.id !== editing.value?.id));
const save = useApiMutation(() => (editing.value ? api.patch(`/finance/accounts/${editing.value.id}`, { ...form, subtype: form.subtype || null }) : api.post('/finance/accounts', { ...form, subtype: form.subtype || null })), { success: 'Account saved', invalidate: [['finance']], onSuccess: () => (open.value = false) });

interface Mapping { key: string; accountId: string; code: string; name: string; allowedTypes: string[] }
const mappings = useApiQuery(['finance', 'mappings'], () => api.get<{ data: Mapping[] }>('/finance/account-mappings').then((r) => r.data), { enabled: () => tab.value === 'mappings' });
const saveMapping = useApiMutation((m: { key: string; accountId: string }) => api.put('/finance/account-mappings', { mappings: { [m.key]: m.accountId } }), { success: 'Posting role remapped', invalidate: [['finance']] });
const roleLabel = (k: string) => k.replace(/_/g, ' ').replace(/\b\w/, (c) => c.toUpperCase());
</script>
<template>
  <div class="page">
    <UiPageHeader title="Chart of accounts" description="Cambodia-oriented starting chart. Every automatic posting goes through the posting roles below.">
      <template #actions><UiPermissionGate permission="accounts.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">New account</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[{ key: 'accounts', label: 'Accounts' }, { key: 'mappings', label: 'Posting roles' }, { key: 'policies', label: 'Accounting policies' }]" class="mb" />
    <FinanceSettingsPanel v-if="tab === 'policies'" />
    <UiCard v-if="tab === 'accounts'" flush :padded="false">
      <div class="pad"><UiSearchInput v-model="search" placeholder="Search code or name" /></div>
      <UiDataTable :columns="[{ key: 'name', label: 'Account' }, { key: 'accountType', label: 'Type', hideBelow: 'sm' }, { key: 'balance', label: 'Balance', align: 'right' }, { key: 'flags', label: '', width: '60px' }]" :rows="tree" :loading="accounts.isLoading.value" dense :clickable="session.can('accounts.manage')" @row-click="edit">
        <template #cell-name="{ row }">
          <span :style="{ paddingLeft: `${row.depth * 20}px` }" :class="{ header: !row.isPostable }"><span class="mono code">{{ row.code }}</span> {{ row.name }}</span>
          <UiStatusBadge v-if="!row.active" status="inactive" />
        </template>
        <template #cell-accountType="{ row }"><span class="muted">{{ typeLabel[row.accountType] }}</span></template>
        <template #cell-balance="{ row }"><span v-if="row.isPostable" :class="{ 'num-neg': Number(row.balance) < 0 }">{{ formatMoney(row.balance, session.currency) }}</span></template>
        <template #cell-flags="{ row }"><Lock v-if="row.mappings?.length" class="lock" :aria-label="`Used by posting roles: ${row.mappings.join(', ')}`" /></template>
      </UiDataTable>
    </UiCard>
    <UiCard v-else title="Posting roles" description="Where automatic entries land. Remap a role to another postable account of a compatible type." flush>
      <UiDataTable :columns="[{ key: 'key', label: 'Posting role' }, { key: 'account', label: 'Account' }]" :rows="mappings.data.value" :row-key="(m) => m.key" :loading="mappings.isLoading.value" dense>
        <template #cell-key="{ row }"><span class="cell-title">{{ roleLabel(row.key) }}</span><div class="cell-sub mono">{{ row.key }}</div></template>
        <template #cell-account="{ row }">
          <UiSelect v-if="session.can('accounts.manage')" :model-value="row.accountId" :options="accounts.options(row.allowedTypes)" :aria-label="`Account for ${row.key}`" @update:model-value="(v) => v && v !== row.accountId && saveMapping.mutate({ key: row.key, accountId: String(v) })" />
          <span v-else>{{ row.code }} · {{ row.name }}</span>
        </template>
      </UiDataTable>
    </UiCard>
    <UiDrawer v-model:open="open" :title="editing ? `${editing.code} ${editing.name}` : 'New account'" width="520px">
      <form id="acct-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
        <div class="form-grid">
          <UiFormField label="Code" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.code" class="mono" /></template></UiFormField>
          <UiFormField label="Type" :hint="editing?.isSystem ? 'System accounts keep their type' : undefined"><template #default="{ id }"><UiSelect :id="id" v-model="form.accountType" :options="ACCOUNT_TYPES" :disabled="editing?.isSystem" /></template></UiFormField>
        </div>
        <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" /></template></UiFormField>
        <UiFormField label="Parent (header) account"><template #default="{ id }"><UiSelect :id="id" v-model="form.parentId" :options="headers.map((h) => ({ value: h.id, label: `${h.code} · ${h.name}` }))" placeholder="None" /></template></UiFormField>
        <UiSwitch v-model="form.isPostable" label="Receives postings" description="Turn off for grouping (header) accounts." />
        <UiSwitch v-if="editing" v-model="form.active" label="Active" />
        <UiFormField label="Description"><template #default="{ id }"><UiTextarea :id="id" v-model="form.description" :rows="2" /></template></UiFormField>
        <p v-if="editing?.mappings?.length" class="muted">Used by posting roles: {{ editing.mappings.join(', ') }}</p>
      </form>
      <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="acct-form" :icon="Pencil" :loading="save.isPending.value">Save</UiButton></template>
    </UiDrawer>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.pad { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); max-width: 420px; }
.code { color: var(--text-subtle); margin-right: 6px; }
.header { font-weight: var(--weight-semibold); }
.lock { width: 14px; height: 14px; color: var(--text-subtle); }
</style>
