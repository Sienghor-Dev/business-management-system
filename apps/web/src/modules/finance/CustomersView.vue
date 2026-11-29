<script setup lang="ts">
import { reactive, ref, watch } from 'vue';
import { Plus, Users } from 'lucide-vue-next';
import { UiButton, UiCard, UiCurrencyInput, UiDataTable, UiDatePicker, UiDrawer, UiEmptyState, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, UiTextInput, UiTextarea, formatDate, formatMoney } from '@bms/ui';
import { computed } from 'vue';
import { api } from '@/app/api';
import { today, useCashAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface Customer { id: string; code: string | null; name: string; phone: string | null; email: string | null; taxId: string | null; address: string | null; creditLimit: string | null; paymentTermsDays: number; active: boolean; balanceDue: string }
const session = useSession();
const cash = useCashAccounts();
const search = ref('');
const list = useApiQuery(computed(() => ['finance', 'customers', search.value]), () => api.get<{ data: Customer[] }>('/finance/customers', { search: search.value }).then((r) => r.data), { keepPrevious: true });
const formOpen = ref(false);
const editing = ref<Customer | null>(null);
const form = reactive({ name: '', phone: '', email: '', taxId: '', address: '', creditLimit: '', paymentTermsDays: '0' });
function edit(c?: Customer) {
  editing.value = c ?? null;
  Object.assign(form, c ? { name: c.name, phone: c.phone ?? '', email: c.email ?? '', taxId: c.taxId ?? '', address: c.address ?? '', creditLimit: c.creditLimit ? String(Number(c.creditLimit)) : '', paymentTermsDays: String(c.paymentTermsDays) } : { name: '', phone: '', email: '', taxId: '', address: '', creditLimit: '', paymentTermsDays: '0' });
  formOpen.value = true;
}
const body = () => ({ name: form.name, phone: form.phone || null, email: form.email || null, taxId: form.taxId || null, address: form.address || null, creditLimit: form.creditLimit || null, paymentTermsDays: Number(form.paymentTermsDays) || 0 });
const save = useApiMutation(() => (editing.value ? api.patch(`/finance/customers/${editing.value.id}`, body()) : api.post('/finance/customers', body())), { success: 'Customer saved', invalidate: [['finance']], onSuccess: () => (formOpen.value = false) });

const statementFor = ref<Customer | null>(null);
const statement = useApiQuery(computed(() => ['finance', 'statement', statementFor.value?.id]), () => api.get<{ data: { sales: { id: string; saleNo: string; date: string; total: string; balanceDue: string; status: string }[]; payments: { paymentNo: string; paymentDate: string; amount: string }[] } }>(`/finance/customers/${statementFor.value!.id}`).then((r) => r.data), { enabled: () => !!statementFor.value });
const payFor = ref<{ id: string; saleNo: string; balanceDue: string } | null>(null);
const pay = reactive({ cashAccountId: null as string | null, amount: '', paymentDate: today(session.timezone), reference: '' });
watch(payFor, (s) => s && Object.assign(pay, { cashAccountId: cash.data.value?.find((a) => a.accountKind === 'cash')?.id ?? null, amount: String(Number(s.balanceDue)), paymentDate: today(session.timezone), reference: '' }));
const receive = useApiMutation(() => api.post('/finance/customer-payments', { saleId: payFor.value!.id, ...pay, reference: pay.reference || null }), { success: 'Payment received', invalidate: [['finance']], onSuccess: () => (payFor.value = null) });
</script>
<template>
  <div class="page">
    <UiPageHeader title="Customers" description="Customers who buy on credit, their balances and payments.">
      <template #actions><UiPermissionGate permission="customers.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">New customer</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <UiCard flush :padded="false">
      <div class="pad"><UiSearchInput v-model="search" placeholder="Name or phone" /></div>
      <UiDataTable :columns="[{ key: 'name', label: 'Customer' }, { key: 'phone', label: 'Phone', hideBelow: 'sm' }, { key: 'paymentTermsDays', label: 'Terms', align: 'right', hideBelow: 'md' }, { key: 'balanceDue', label: 'Owes', align: 'right' }]" :rows="list.data.value" :loading="list.isFetching.value" clickable @row-click="(c) => (statementFor = c)">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span> <UiStatusBadge v-if="!row.active" status="inactive" /><div class="cell-sub">{{ row.taxId ?? '' }}</div></template>
        <template #cell-paymentTermsDays="{ row }">{{ row.paymentTermsDays }} days</template>
        <template #cell-balanceDue="{ row }"><span :class="{ subtle: Number(row.balanceDue) === 0 }">{{ formatMoney(row.balanceDue, session.currency) }}</span></template>
        <template #empty><UiEmptyState :icon="Users" title="No customers yet" description="Add customers to sell on credit and track what they owe." /></template>
      </UiDataTable>
    </UiCard>
    <UiDrawer :open="!!statementFor" :title="statementFor?.name ?? ''" :description="`Owes ${formatMoney(statementFor?.balanceDue, session.currency)}`" width="560px" @update:open="(v) => !v && (statementFor = null)">
      <UiDataTable :columns="[{ key: 'saleNo', label: 'Sale' }, { key: 'date', label: 'Date' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'balanceDue', label: 'Due', align: 'right' }, { key: 'act', label: '' }]" :rows="statement.data.value?.sales" dense empty-title="No credit sales">
        <template #cell-saleNo="{ row }"><RouterLink :to="`/sales/${row.id}`" class="mono">{{ row.saleNo }}</RouterLink></template>
        <template #cell-date="{ row }">{{ formatDate(row.date) }}</template>
        <template #cell-total="{ row }">{{ formatMoney(row.total, session.currency) }}</template>
        <template #cell-balanceDue="{ row }">{{ formatMoney(row.balanceDue, session.currency) }}</template>
        <template #cell-act="{ row }"><UiPermissionGate permission="customers.manage"><UiButton v-if="Number(row.balanceDue) > 0 && row.status === 'completed'" size="sm" @click="payFor = row">Receive</UiButton></UiPermissionGate></template>
      </UiDataTable>
      <template #footer><UiPermissionGate permission="customers.manage"><UiButton @click="edit(statementFor!); statementFor = null">Edit customer</UiButton></UiPermissionGate></template>
    </UiDrawer>
    <UiDrawer v-model:open="formOpen" :title="editing ? editing.name : 'New customer'" width="480px">
      <form id="cust-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
        <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" autofocus /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Phone"><template #default="{ id }"><UiTextInput :id="id" v-model="form.phone" /></template></UiFormField>
          <UiFormField label="Email"><template #default="{ id }"><UiTextInput :id="id" v-model="form.email" type="email" /></template></UiFormField>
          <UiFormField label="Tax ID"><template #default="{ id }"><UiTextInput :id="id" v-model="form.taxId" /></template></UiFormField>
          <UiFormField label="Payment terms (days)"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.paymentTermsDays" :decimals="0" /></template></UiFormField>
          <UiFormField label="Credit limit"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.creditLimit" :currency="session.currency" /></template></UiFormField>
        </div>
        <UiFormField label="Address"><template #default="{ id }"><UiTextarea :id="id" v-model="form.address" :rows="2" /></template></UiFormField>
      </form>
      <template #footer><UiButton @click="formOpen = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="cust-form" :disabled="!form.name" :loading="save.isPending.value">Save</UiButton></template>
    </UiDrawer>
    <UiModal :open="!!payFor" :title="`Receive payment for ${payFor?.saleNo}`" size="sm" @update:open="(v) => !v && (payFor = null)">
      <div class="ui-stack">
        <UiFormField label="Into"><template #default="{ id }"><UiSelect :id="id" v-model="pay.cashAccountId" :options="cash.options.value" /></template></UiFormField>
        <div class="form-grid"><UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="pay.amount" :currency="session.currency" /></template></UiFormField><UiFormField label="Date"><template #default="{ id }"><UiDatePicker :id="id" v-model="pay.paymentDate" /></template></UiFormField></div>
        <UiFormField label="Reference"><template #default="{ id }"><UiTextInput :id="id" v-model="pay.reference" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="payFor = null">Cancel</UiButton><UiButton variant="primary" :disabled="!pay.cashAccountId || !pay.amount" :loading="receive.isPending.value" @click="receive.mutate(undefined)">Receive</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.pad { padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); max-width: 420px; }
</style>
