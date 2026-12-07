<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { UiButton, UiCurrencyInput, UiDatePicker, UiDrawer, UiFormField, UiNumberInput, UiSwitch, UiTextInput, UiTextarea } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation } from '@/app/query';
import { useSession } from '@/app/session';
import type { Customer } from '@/app/types';

/** Add or edit a customer. Credit fields appear when the business has Finance (selling on credit). */
const props = defineProps<{ customer?: Customer | null }>();
const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{ saved: [Customer] }>();
const session = useSession();
const credit = computed(() => session.hasFeature('finance.receivables'));

const blank = { name: '', phone: '', email: '', birthday: null as string | null, tags: '', notes: '', code: '', taxId: '', address: '', creditLimit: '', paymentTermsDays: '0', active: true };
const form = reactive({ ...blank });
watch(open, (o) => {
  if (!o) return;
  const c = props.customer;
  Object.assign(
    form,
    c
      ? {
          name: c.name, phone: c.phone ?? '', email: c.email ?? '', birthday: c.birthday, tags: c.tags.join(', '), notes: c.notes ?? '', code: c.code ?? '', taxId: c.taxId ?? '',
          address: c.address ?? '', creditLimit: c.creditLimit ? String(Number(c.creditLimit)) : '', paymentTermsDays: String(c.paymentTermsDays), active: c.active,
        }
      : blank,
  );
});
const tags = () => [...new Set(form.tags.split(/[;,]/).map((t) => t.trim()).filter(Boolean))];
const body = () => ({
  name: form.name, phone: form.phone || null, email: form.email || null, birthday: form.birthday || null, tags: tags(), notes: form.notes || null,
  code: form.code || null, taxId: form.taxId || null, address: form.address || null,
  ...(credit.value ? { creditLimit: form.creditLimit || null, paymentTermsDays: Number(form.paymentTermsDays) || 0 } : {}),
  ...(props.customer ? { active: form.active } : {}),
});
const save = useApiMutation(
  () => (props.customer ? api.patch<{ data: Customer }>(`/customers/${props.customer.id}`, body()) : api.post<{ data: Customer }>('/customers', body())).then((r) => r.data),
  { success: 'Customer saved', invalidate: [['customers'], ['finance']], onSuccess: (c) => { open.value = false; emit('saved', c); } },
);
</script>
<template>
  <UiDrawer v-model:open="open" :title="customer ? `Edit ${customer.name}` : 'New customer'" width="520px">
    <form id="customer-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
      <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" autofocus /></template></UiFormField>
      <div class="form-grid">
        <UiFormField label="Phone" hint="One customer per number."><template #default="{ id }"><UiTextInput :id="id" v-model="form.phone" type="tel" inputmode="tel" /></template></UiFormField>
        <UiFormField label="Email"><template #default="{ id }"><UiTextInput :id="id" v-model="form.email" type="email" /></template></UiFormField>
        <UiFormField label="Birthday"><template #default="{ id }"><UiDatePicker :id="id" v-model="form.birthday" /></template></UiFormField>
        <UiFormField label="Tags" hint="Separate with commas, e.g. VIP, wholesale"><template #default="{ id }"><UiTextInput :id="id" v-model="form.tags" /></template></UiFormField>
      </div>
      <UiFormField label="Notes"><template #default="{ id }"><UiTextarea :id="id" v-model="form.notes" :rows="3" placeholder="Preferences, delivery details…" /></template></UiFormField>
      <fieldset v-if="credit" class="group">
        <legend>Credit and invoicing</legend>
        <div class="form-grid">
          <UiFormField label="Credit limit"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.creditLimit" :currency="session.currency" /></template></UiFormField>
          <UiFormField label="Payment terms (days)"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.paymentTermsDays" :decimals="0" /></template></UiFormField>
          <UiFormField label="Customer code"><template #default="{ id }"><UiTextInput :id="id" v-model="form.code" /></template></UiFormField>
          <UiFormField label="Tax ID"><template #default="{ id }"><UiTextInput :id="id" v-model="form.taxId" /></template></UiFormField>
        </div>
        <UiFormField label="Address"><template #default="{ id }"><UiTextarea :id="id" v-model="form.address" :rows="2" /></template></UiFormField>
      </fieldset>
      <UiSwitch v-if="customer" v-model="form.active" label="Active (shown at the till)" />
    </form>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" type="submit" form="customer-form" :disabled="!form.name.trim()" :loading="save.isPending.value">Save</UiButton>
    </template>
  </UiDrawer>
</template>
<style scoped>
.group { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-4); margin: 0; display: grid; gap: var(--space-4); }
.group legend { padding: 0 var(--space-2); font-weight: var(--weight-semibold); font-size: var(--text-sm); color: var(--text-muted); }
</style>
