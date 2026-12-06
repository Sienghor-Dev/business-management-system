<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { UiButton, UiCurrencyInput, UiDatePicker, UiDrawer, UiFormField, UiNumberInput, UiSelect, UiSwitch, UiTabs, UiTextInput, UiDataTable, formatDate, formatMoney } from '@bms/ui';
import { api } from '@/app/api';
import { today, useCashAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ employeeId?: string | null }>();
const session = useSession();
const cash = useCashAccounts();
const tab = ref('profile');
interface Detail { id: string; employeeCode: string; firstName: string; lastName: string; [k: string]: unknown; compensation: { id: string; salaryType: string; amount: string; currency: string; effectiveFrom: string }[]; recurringComponents: { id: string; name: string; amount: string; effectiveFrom: string; effectiveTo: string | null }[]; loans: { id: string; loanType: string; principal: string; outstandingBalance: string; installmentAmount: string; status: string; disbursedDate: string }[] }
const detail = useApiQuery(computed(() => ['payroll', 'employee', props.employeeId]), () => api.get<{ data: Detail }>(`/payroll/employees/${props.employeeId}`).then((r) => r.data), { enabled: () => !!props.employeeId && open.value });
const components = useApiQuery(['payroll', 'components'], () => api.get<{ data: { id: string; code: string; name: string; componentType: string; active: boolean }[] }>('/payroll/components').then((r) => r.data));
const blank = () => ({ employeeCode: '', firstName: '', lastName: '', position: '', department: '', phone: '', email: '', hireDate: today(session.timezone), taxResidency: 'resident', dependents: '0', nssfNumber: '', socialSecurityEnrolled: true, paymentMethod: 'bank_transfer', bankName: '', bankAccountName: '', bankAccountNumber: '', employmentType: 'full_time', employmentStatus: 'active', salaryType: 'monthly', amount: '', currency: session.currency });
const form = reactive(blank());
watch([open, () => detail.data.value], () => {
  if (!open.value) return;
  tab.value = 'profile';
  const d = detail.data.value;
  Object.assign(form, blank(), d && props.employeeId ? Object.fromEntries(Object.entries(d).filter(([k]) => k in form).map(([k, v]) => [k, v === null ? '' : typeof v === 'number' ? String(v) : v])) : {});
}, { immediate: true });
const nul = (v: string) => (v === '' ? null : v);
const profileBody = () => ({
  employeeCode: form.employeeCode, firstName: form.firstName, lastName: form.lastName, position: nul(form.position), department: nul(form.department), phone: nul(form.phone), email: nul(form.email),
  hireDate: form.hireDate, taxResidency: form.taxResidency, dependents: Number(form.dependents) || 0, nssfNumber: nul(form.nssfNumber), socialSecurityEnrolled: form.socialSecurityEnrolled,
  paymentMethod: form.paymentMethod, bankName: nul(form.bankName), bankAccountName: nul(form.bankAccountName), bankAccountNumber: form.bankAccountNumber.startsWith('••') ? undefined : nul(form.bankAccountNumber),
  employmentType: form.employmentType, employmentStatus: form.employmentStatus,
});
const save = useApiMutation(() => (props.employeeId ? api.patch(`/payroll/employees/${props.employeeId}`, profileBody()) : api.post('/payroll/employees', { ...profileBody(), compensation: { salaryType: form.salaryType, amount: form.amount, currency: form.currency, effectiveFrom: form.hireDate } })), { success: 'Employee saved', invalidate: [['payroll']], onSuccess: () => !props.employeeId && (open.value = false) });
const comp = reactive({ salaryType: 'monthly', amount: '', currency: session.currency, effectiveFrom: today(session.timezone) });
const saveComp = useApiMutation(() => api.post(`/payroll/employees/${props.employeeId}/compensation`, comp), { success: 'Salary change recorded', invalidate: [['payroll']] });
const rc = reactive({ componentId: null as string | null, amount: '', effectiveFrom: today(session.timezone) });
const saveRc = useApiMutation(() => api.post(`/payroll/employees/${props.employeeId}/components`, rc), { success: 'Allowance added', invalidate: [['payroll']] });
const loan = reactive({ loanType: 'advance', principal: '', installmentAmount: '', cashAccountId: null as string | null, disbursedDate: today(session.timezone) });
const saveLoan = useApiMutation(() => api.post('/payroll/loans', { ...loan, employeeId: props.employeeId }), { success: 'Advance disbursed', invalidate: [['payroll'], ['finance']] });
</script>
<template>
  <UiDrawer v-model:open="open" :title="employeeId ? `${form.firstName} ${form.lastName}` : 'New employee'" :description="employeeId ? form.employeeCode : 'Payroll profile'" width="620px">
    <UiTabs v-if="employeeId" v-model="tab" :tabs="[{ key: 'profile', label: 'Profile' }, { key: 'pay', label: 'Salary & allowances' }, { key: 'loans', label: 'Advances' }]" class="mb" />
    <form v-if="tab === 'profile'" id="emp-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
      <div class="form-grid">
        <UiFormField label="Employee ID" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.employeeCode" /></template></UiFormField>
        <UiFormField label="Hire date"><template #default="{ id }"><UiDatePicker :id="id" v-model="form.hireDate" /></template></UiFormField>
        <UiFormField label="First name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.firstName" /></template></UiFormField>
        <UiFormField label="Last name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.lastName" /></template></UiFormField>
        <UiFormField label="Position"><template #default="{ id }"><UiTextInput :id="id" v-model="form.position" /></template></UiFormField>
        <UiFormField label="Department"><template #default="{ id }"><UiTextInput :id="id" v-model="form.department" /></template></UiFormField>
        <UiFormField label="Employment type"><template #default="{ id }"><UiSelect :id="id" v-model="form.employmentType" :options="[{ value: 'full_time', label: 'Full-time' }, { value: 'part_time', label: 'Part-time' }, { value: 'contract', label: 'Contract' }, { value: 'casual', label: 'Casual' }]" /></template></UiFormField>
        <UiFormField label="Status"><template #default="{ id }"><UiSelect :id="id" v-model="form.employmentStatus" :options="[{ value: 'active', label: 'Active' }, { value: 'on_leave', label: 'On leave' }, { value: 'terminated', label: 'Terminated' }]" /></template></UiFormField>
        <UiFormField label="Tax residency" hint="Non-residents: flat 20%"><template #default="{ id }"><UiSelect :id="id" v-model="form.taxResidency" :options="[{ value: 'resident', label: 'Resident' }, { value: 'non_resident', label: 'Non-resident' }]" /></template></UiFormField>
        <UiFormField label="Qualifying dependents" hint="Spouse + minor children"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.dependents" :decimals="0" stepper :min="0" /></template></UiFormField>
        <UiFormField label="NSSF number"><template #default="{ id }"><UiTextInput :id="id" v-model="form.nssfNumber" /></template></UiFormField>
        <UiFormField label="Paid by"><template #default="{ id }"><UiSelect :id="id" v-model="form.paymentMethod" :options="[{ value: 'bank_transfer', label: 'Bank transfer' }, { value: 'cash', label: 'Cash' }]" /></template></UiFormField>
        <template v-if="form.paymentMethod === 'bank_transfer'">
          <UiFormField label="Bank"><template #default="{ id }"><UiTextInput :id="id" v-model="form.bankName" /></template></UiFormField>
          <UiFormField label="Account number"><template #default="{ id }"><UiTextInput :id="id" v-model="form.bankAccountNumber" /></template></UiFormField>
        </template>
        <template v-if="!employeeId">
          <UiFormField label="Salary type"><template #default="{ id }"><UiSelect :id="id" v-model="form.salaryType" :options="[{ value: 'monthly', label: 'Monthly' }, { value: 'daily', label: 'Daily wage' }, { value: 'hourly', label: 'Hourly wage' }]" /></template></UiFormField>
          <UiFormField label="Amount" required><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.amount" :currency="form.currency" /></template></UiFormField>
        </template>
      </div>
      <UiSwitch v-model="form.socialSecurityEnrolled" label="Enrolled in NSSF" />
    </form>
    <div v-else-if="tab === 'pay'" class="ui-stack">
      <UiDataTable :columns="[{ key: 'effectiveFrom', label: 'From' }, { key: 'salaryType', label: 'Type' }, { key: 'amount', label: 'Amount', align: 'right' }]" :rows="detail.data.value?.compensation" dense>
        <template #cell-effectiveFrom="{ row }">{{ formatDate(row.effectiveFrom) }}</template>
        <template #cell-amount="{ row }">{{ formatMoney(row.amount, row.currency) }}</template>
      </UiDataTable>
      <div class="inline-form"><UiSelect v-model="comp.salaryType" :options="[{ value: 'monthly', label: 'Monthly' }, { value: 'daily', label: 'Daily' }, { value: 'hourly', label: 'Hourly' }]" aria-label="Type" /><UiCurrencyInput v-model="comp.amount" :currency="comp.currency" aria-label="Amount" /><UiDatePicker v-model="comp.effectiveFrom" aria-label="Effective from" /><UiButton :disabled="!comp.amount" :loading="saveComp.isPending.value" @click="saveComp.mutate(undefined)">Change salary</UiButton></div>
      <h4>Recurring allowances & deductions</h4>
      <UiDataTable :columns="[{ key: 'name', label: 'Component' }, { key: 'effectiveFrom', label: 'From' }, { key: 'amount', label: 'Amount', align: 'right' }]" :rows="detail.data.value?.recurringComponents" dense empty-title="None">
        <template #cell-effectiveFrom="{ row }">{{ formatDate(row.effectiveFrom) }}</template>
        <template #cell-amount="{ row }">{{ formatMoney(row.amount, session.currency) }}</template>
      </UiDataTable>
      <div class="inline-form"><UiSelect v-model="rc.componentId" :options="(components.data.value ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))" placeholder="Component" aria-label="Component" /><UiCurrencyInput v-model="rc.amount" :currency="session.currency" aria-label="Amount" /><UiDatePicker v-model="rc.effectiveFrom" aria-label="From" /><UiButton :disabled="!rc.componentId || !rc.amount" :loading="saveRc.isPending.value" @click="saveRc.mutate(undefined)">Add</UiButton></div>
    </div>
    <div v-else class="ui-stack">
      <UiDataTable :columns="[{ key: 'loanType', label: 'Type' }, { key: 'disbursedDate', label: 'Date' }, { key: 'principal', label: 'Amount', align: 'right' }, { key: 'outstandingBalance', label: 'Outstanding', align: 'right' }]" :rows="detail.data.value?.loans" dense empty-title="No advances">
        <template #cell-disbursedDate="{ row }">{{ formatDate(row.disbursedDate) }}</template>
        <template #cell-principal="{ row }">{{ formatMoney(row.principal, session.currency) }}</template>
        <template #cell-outstandingBalance="{ row }">{{ formatMoney(row.outstandingBalance, session.currency) }}</template>
      </UiDataTable>
      <div v-if="session.can('payroll.pay')" class="form-grid">
        <UiFormField label="Type"><template #default="{ id }"><UiSelect :id="id" v-model="loan.loanType" :options="[{ value: 'advance', label: 'Salary advance' }, { value: 'loan', label: 'Staff loan' }]" /></template></UiFormField>
        <UiFormField label="Pay from"><template #default="{ id }"><UiSelect :id="id" v-model="loan.cashAccountId" :options="cash.options.value" placeholder="Choose" /></template></UiFormField>
        <UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="loan.principal" :currency="session.currency" /></template></UiFormField>
        <UiFormField label="Deduct per payroll"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="loan.installmentAmount" :currency="session.currency" /></template></UiFormField>
        <UiButton class="span-2" :disabled="!loan.principal || !loan.installmentAmount || !loan.cashAccountId" :loading="saveLoan.isPending.value" @click="saveLoan.mutate(undefined)">Disburse</UiButton>
      </div>
    </div>
    <template #footer><UiButton @click="open = false">Close</UiButton><UiButton v-if="tab === 'profile' && session.can('employees.manage')" variant="primary" type="submit" form="emp-form" :disabled="!form.employeeCode || !form.firstName || !form.lastName || (!employeeId && !form.amount)" :loading="save.isPending.value">Save</UiButton></template>
  </UiDrawer>
</template>
<style scoped>
.mb { margin-bottom: var(--space-4); }
.inline-form { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1fr) auto; gap: var(--space-2); }
h4 { margin-top: var(--space-3); }
</style>
