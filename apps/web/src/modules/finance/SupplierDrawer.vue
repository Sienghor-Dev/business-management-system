<script setup lang="ts">
import { reactive, watch } from 'vue';
import { UiButton, UiDrawer, UiFormField, UiNumberInput, UiSelect, UiSwitch, UiTextInput, UiTextarea } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation } from '@/app/query';
import type { Supplier } from '@/app/finance';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ supplier?: Supplier | null }>();
const emit = defineEmits<{ saved: [Supplier] }>();
const blank = () => ({ code: '', name: '', contactName: '', phone: '', email: '', address: '', taxId: '', taxResidency: 'resident' as 'resident' | 'non_resident', paymentTermsDays: '0', notes: '', active: true });
const form = reactive(blank());
watch(open, (v) => v && Object.assign(form, blank(), props.supplier ? { ...props.supplier, paymentTermsDays: String(props.supplier.paymentTermsDays) } : {}));
const nullIfEmpty = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, v === '' ? null : v]));
const save = useApiMutation(async () => {
  const body = { ...nullIfEmpty(form), name: form.name, paymentTermsDays: Number(form.paymentTermsDays) || 0 };
  return (props.supplier ? await api.patch<{ data: Supplier }>(`/finance/suppliers/${props.supplier.id}`, body) : await api.post<{ data: Supplier }>('/finance/suppliers', body)).data;
}, { success: 'Supplier saved', invalidate: [['finance']], onSuccess: (s) => { open.value = false; emit('saved', s); } });
</script>
<template>
  <UiDrawer v-model:open="open" :title="supplier ? supplier.name : 'New supplier'" width="520px">
    <form id="supplier-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
      <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" autofocus /></template></UiFormField>
      <div class="form-grid">
        <UiFormField label="Code"><template #default="{ id }"><UiTextInput :id="id" v-model="form.code" /></template></UiFormField>
        <UiFormField label="Tax ID (VATTIN)"><template #default="{ id }"><UiTextInput :id="id" v-model="form.taxId" /></template></UiFormField>
        <UiFormField label="Contact person"><template #default="{ id }"><UiTextInput :id="id" v-model="form.contactName" /></template></UiFormField>
        <UiFormField label="Phone"><template #default="{ id }"><UiTextInput :id="id" v-model="form.phone" /></template></UiFormField>
        <UiFormField label="Email"><template #default="{ id }"><UiTextInput :id="id" v-model="form.email" type="email" /></template></UiFormField>
        <UiFormField label="Payment terms (days)"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.paymentTermsDays" :decimals="0" /></template></UiFormField>
        <UiFormField label="Tax residency" hint="Drives withholding tax rules"><template #default="{ id }"><UiSelect :id="id" v-model="form.taxResidency" :options="[{ value: 'resident', label: 'Resident' }, { value: 'non_resident', label: 'Non-resident' }]" /></template></UiFormField>
      </div>
      <UiFormField label="Address"><template #default="{ id }"><UiTextarea :id="id" v-model="form.address" :rows="2" /></template></UiFormField>
      <UiFormField label="Notes"><template #default="{ id }"><UiTextarea :id="id" v-model="form.notes" :rows="2" /></template></UiFormField>
      <UiSwitch v-if="supplier" v-model="form.active" label="Active" />
    </form>
    <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="supplier-form" :loading="save.isPending.value" :disabled="!form.name">Save</UiButton></template>
  </UiDrawer>
</template>
