<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiButton, UiFormField, UiModal, UiSelect, UiTextInput } from '@bms/ui';
import type { DiningTable } from '@/app/types';
import type { BillTarget } from './useOpenBill';

/** Where a bill goes: a free table, or a name ("Dara", "Grab #1823") for a bill without a table. */
const props = defineProps<{
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  freeTables: DiningTable[];
  /** A name only (no table to choose). */
  nameOnly?: boolean;
  initialTableId?: string | null;
  initialName?: string | null;
  busy?: boolean;
}>();
const emit = defineEmits<{ 'update:open': [boolean]; confirm: [BillTarget] }>();

const tableId = ref<string | null>(null);
const name = ref('');
watch(
  () => props.open,
  (o) => {
    if (!o) return;
    tableId.value = props.initialTableId ?? null;
    name.value = props.initialName ?? '';
  },
  { immediate: true },
);
const tableOptions = computed(() => props.freeTables.map((t) => ({ value: t.id, label: t.area ? `${t.name} · ${t.area}` : t.name })));
const valid = computed(() => !!tableId.value || !!name.value.trim());
function confirm() {
  if (!valid.value) return;
  emit('confirm', { tableId: props.nameOnly ? null : tableId.value, name: name.value.trim() || null });
}
</script>
<template>
  <UiModal :open="open" :title="title" :description="description" size="sm" @update:open="(v) => emit('update:open', v)">
    <form class="ui-stack" @submit.prevent="confirm">
      <UiFormField v-if="!nameOnly" label="Table" :hint="freeTables.length ? undefined : 'No free tables: give the bill a name instead.'">
        <template #default="{ id }"><UiSelect :id="id" v-model="tableId" :options="tableOptions" placeholder="No table" /></template>
      </UiFormField>
      <UiFormField label="Name" :hint="nameOnly || !tableId ? 'A customer, a pager number or a delivery order' : 'Optional, e.g. the customer\'s name'">
        <template #default="{ id }"><UiTextInput :id="id" v-model="name" maxlength="60" :autofocus="nameOnly" placeholder="e.g. Dara" /></template>
      </UiFormField>
    </form>
    <template #footer>
      <UiButton @click="emit('update:open', false)">Cancel</UiButton>
      <UiButton variant="primary" :disabled="!valid" :loading="busy" @click="confirm">{{ confirmLabel }}</UiButton>
    </template>
  </UiModal>
</template>
