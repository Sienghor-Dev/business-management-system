<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { FolderTree, Pencil, Plus } from 'lucide-vue-next';
import { UiButton, UiCard, UiEmptyState, UiFormField, UiModal, UiPageHeader, UiPermissionGate, UiSelect, UiSkeleton, UiStatusBadge, UiSwitch, UiTextInput, UiTextarea } from '@bms/ui';
import { api } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import type { Category, Unit } from '@/app/types';

const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const units = useApiQuery(['units'], () => api.get<{ data: Unit[] }>('/units').then((r) => r.data));
const tree = computed(() => {
  const list = categories.data.value ?? [];
  const walk = (pid: string | null, depth: number): (Category & { depth: number })[] => list.filter((c) => c.parentId === pid).flatMap((c) => [{ ...c, depth }, ...walk(c.id, depth + 1)]);
  return walk(null, 0);
});

const open = ref(false);
const editingId = ref<string | null>(null);
const form = reactive({ name: '', parentId: null as string | null, description: '', active: true });
function edit(c?: Category, parentId: string | null = null) {
  editingId.value = c?.id ?? null;
  Object.assign(form, c ? { name: c.name, parentId: c.parentId, description: c.description ?? '', active: c.active } : { name: '', parentId, description: '', active: true });
  open.value = true;
}
const save = useApiMutation(() => (editingId.value ? api.patch(`/categories/${editingId.value}`, form) : api.post('/categories', form)), {
  success: 'Category saved',
  invalidate: [['categories']],
  onSuccess: () => (open.value = false),
});
const errors = computed(() => fieldErrors(save.error.value));

const unitOpen = ref(false);
const unitForm = reactive({ code: '', name: '', allowFraction: false });
const saveUnit = useApiMutation(() => api.post('/units', unitForm), { success: 'Unit added', invalidate: [['units']], onSuccess: () => { unitOpen.value = false; Object.assign(unitForm, { code: '', name: '', allowFraction: false }); } });
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Categories & units" description="Organize products into groups and sub-groups.">
      <template #actions><UiPermissionGate permission="categories.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">New category</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <div class="ui-stack">
      <UiCard flush :padded="false">
        <div v-if="categories.isLoading.value" class="pad"><UiSkeleton :lines="5" /></div>
        <UiEmptyState v-else-if="!tree.length" :icon="FolderTree" title="No categories yet" description="Categories make products easier to find and report on.">
          <UiPermissionGate permission="categories.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">Create a category</UiButton></UiPermissionGate>
        </UiEmptyState>
        <ul v-else class="tree">
          <li v-for="c in tree" :key="c.id" :style="{ paddingLeft: `${20 + c.depth * 24}px` }">
            <FolderTree class="tree__icon" />
            <span class="tree__name">{{ c.name }}</span>
            <UiStatusBadge v-if="!c.active" status="inactive" />
            <RouterLink :to="`/products?categoryId=${c.id}`" class="subtle tree__count">{{ c.productCount }} product{{ c.productCount === 1 ? '' : 's' }}</RouterLink>
            <UiPermissionGate permission="categories.manage">
              <UiButton size="sm" variant="ghost" :icon="Plus" @click="edit(undefined, c.id)">Sub-category</UiButton>
              <UiButton size="sm" variant="ghost" icon-only :icon="Pencil" label="Edit" @click="edit(c)" />
            </UiPermissionGate>
          </li>
        </ul>
      </UiCard>
      <UiCard title="Units of measure">
        <template #actions><UiPermissionGate permission="categories.manage"><UiButton size="sm" :icon="Plus" @click="unitOpen = true">Add unit</UiButton></UiPermissionGate></template>
        <div class="chips">
          <span v-for="u in units.data.value" :key="u.id" class="chip"><strong class="mono">{{ u.code }}</strong> {{ u.name }}<span v-if="u.allowFraction" class="subtle"> · decimals</span></span>
        </div>
      </UiCard>
    </div>
    <UiModal v-model:open="open" :title="editingId ? 'Edit category' : 'New category'" size="sm">
      <form id="cat-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
        <UiFormField label="Name" :error="errors.name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" autofocus /></template></UiFormField>
        <UiFormField label="Parent category">
          <template #default="{ id }"><UiSelect :id="id" v-model="form.parentId" :options="tree.filter((c) => c.id !== editingId).map((c) => ({ value: c.id, label: `${'— '.repeat(c.depth)}${c.name}` }))" placeholder="None (top level)" /></template>
        </UiFormField>
        <UiFormField label="Description"><template #default="{ id }"><UiTextarea :id="id" v-model="form.description" :rows="2" /></template></UiFormField>
        <UiSwitch v-if="editingId" v-model="form.active" label="Active" />
      </form>
      <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="cat-form" :loading="save.isPending.value" :disabled="!form.name.trim()">Save</UiButton></template>
    </UiModal>
    <UiModal v-model:open="unitOpen" title="Add unit" size="sm">
      <form id="unit-form" class="ui-stack" @submit.prevent="saveUnit.mutate(undefined)">
        <div class="form-grid">
          <UiFormField label="Code" required><template #default="{ id }"><UiTextInput :id="id" v-model="unitForm.code" placeholder="ctn" autofocus /></template></UiFormField>
          <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="unitForm.name" placeholder="Carton" /></template></UiFormField>
        </div>
        <UiSwitch v-model="unitForm.allowFraction" label="Allow decimal quantities" description="e.g. 1.5 kg" />
      </form>
      <template #footer><UiButton @click="unitOpen = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="unit-form" :loading="saveUnit.isPending.value">Add unit</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.pad { padding: var(--space-5); }
.tree { list-style: none; margin: 0; padding: 0; }
.tree li { display: flex; align-items: center; gap: var(--space-3); min-height: 52px; padding-right: var(--space-4); border-bottom: 1px solid var(--border); }
.tree li:last-child { border-bottom: 0; }
.tree__icon { width: 16px; height: 16px; color: var(--text-subtle); }
.tree__name { font-weight: var(--weight-medium); }
.tree__count { margin-left: auto; font-size: var(--text-sm); }
.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.chip { padding: 6px 12px; border-radius: 99px; background: var(--surface-sunken); border: 1px solid var(--border); font-size: var(--text-sm); }
</style>
