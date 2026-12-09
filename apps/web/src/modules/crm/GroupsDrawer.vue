<script setup lang="ts">
import { reactive, ref } from 'vue';
import { Pencil, Plus, Trash2, Users } from 'lucide-vue-next';
import { UiButton, UiDrawer, UiEmptyState, UiFormField, UiSkeleton, UiTextInput, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { CustomerGroup } from '@/app/types';

/** Customer groups: named lists such as VIP or Wholesale. Customers go in from their profile, or many at once from the list. */
const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{ show: [group: CustomerGroup] }>();
const session = useSession();
const confirm = useConfirm();
const canManage = session.can('customers.manage');
const groups = useApiQuery(['customer-groups'], () => api.get<{ data: CustomerGroup[] }>('/customer-groups').then((r) => r.data), { enabled: () => open.value });

const editing = ref<CustomerGroup | 'new' | null>(null);
const form = reactive({ name: '', description: '' });
function edit(g: CustomerGroup | 'new') {
  editing.value = g;
  Object.assign(form, g === 'new' ? { name: '', description: '' } : { name: g.name, description: g.description ?? '' });
}
const save = useApiMutation(
  () => {
    const body = { name: form.name.trim(), description: form.description.trim() || null };
    const g = editing.value;
    return g && g !== 'new' ? api.put(`/customer-groups/${g.id}`, body) : api.post('/customer-groups', body);
  },
  { success: 'Group saved', invalidate: [['customer-groups'], ['customers']], onSuccess: () => (editing.value = null) },
);
const remove = useApiMutation((id: string) => api.delete(`/customer-groups/${id}`), { success: 'Group deleted', invalidate: [['customer-groups'], ['customers']] });
async function askRemove(g: CustomerGroup) {
  const r = await confirm({ title: `Delete ${g.name}?`, message: 'Its customers stay; only the group goes.', confirmLabel: 'Delete', tone: 'danger' });
  if (r.confirmed) remove.mutate(g.id);
}
</script>
<template>
  <UiDrawer v-model:open="open" title="Customer groups" description="Group customers to find them quickly and to message them together." width="480px">
    <div class="ui-stack">
      <div v-if="canManage && editing" class="edit">
        <form id="group-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
          <UiFormField label="Name" required :error="fieldErrors(save.error.value).name"><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" maxlength="60" autofocus placeholder="e.g. VIP, Wholesale, Office lunch" /></template></UiFormField>
          <UiFormField label="Description"><template #default="{ id }"><UiTextInput :id="id" v-model="form.description" maxlength="300" /></template></UiFormField>
        </form>
        <div class="edit__actions">
          <UiButton size="sm" @click="editing = null">Cancel</UiButton>
          <UiButton size="sm" variant="primary" type="submit" form="group-form" :disabled="!form.name.trim()" :loading="save.isPending.value">Save group</UiButton>
        </div>
      </div>
      <UiButton v-else-if="canManage" :icon="Plus" @click="edit('new')">New group</UiButton>

      <UiSkeleton v-if="groups.isLoading.value" :lines="3" />
      <UiEmptyState v-else-if="!groups.data.value?.length" :icon="Users" title="No groups yet" description="For example VIP for your best customers, or Wholesale for shops that buy in bulk." compact />
      <ul v-else class="groups">
        <li v-for="g in groups.data.value" :key="g.id">
          <button type="button" class="groups__main" @click="emit('show', g); open = false">
            <strong>{{ g.name }}</strong>
            <span class="muted">{{ g.memberCount }} customer{{ g.memberCount === 1 ? '' : 's' }}<template v-if="g.telegramCount"> · {{ g.telegramCount }} on Telegram</template></span>
            <span v-if="g.description" class="muted small">{{ g.description }}</span>
          </button>
          <template v-if="canManage">
            <UiButton size="sm" variant="ghost" icon-only :icon="Pencil" :label="`Rename ${g.name}`" @click="edit(g)" />
            <UiButton size="sm" variant="ghost" icon-only :icon="Trash2" :label="`Delete ${g.name}`" @click="askRemove(g)" />
          </template>
        </li>
      </ul>
    </div>
  </UiDrawer>
</template>
<style scoped>
.edit { padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); display: flex; flex-direction: column; gap: var(--space-3); }
.edit__actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
.groups { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.groups li { display: flex; align-items: center; gap: var(--space-1); border-bottom: 1px solid var(--border); }
.groups__main { flex: 1; display: flex; flex-direction: column; align-items: flex-start; gap: 2px; padding: var(--space-3) 0; border: 0; background: none; color: inherit; text-align: left; cursor: pointer; }
.small { font-size: var(--text-sm); }
</style>
