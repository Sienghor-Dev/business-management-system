<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { BadgeDollarSign, Plus, UserPlus } from 'lucide-vue-next';
import { UiButton, UiCard, UiDataTable, UiDatePicker, UiEmptyState, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiTabs, UiTextInput, formatDate, formatMoney } from '@bms/ui';
import { monthRange } from '@bms/shared';
import { api } from '@/app/api';
import { today } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import EmployeeDrawer from './EmployeeDrawer.vue';

interface Run { id: string; runNo: string; name: string; periodStart: string; periodEnd: string; paymentDate: string; status: string; currency: string; totalGross: string; totalNet: string; totalTax: string }
interface Emp { id: string; employeeCode: string; firstName: string; lastName: string; position: string | null; employmentStatus: string; taxResidency: string; salaryType: string | null; salary: string | null; currency: string | null }
const router = useRouter();
const session = useSession();
const tab = ref(session.can('payroll.view') ? 'runs' : 'employees');
const runs = useApiQuery(['payroll', 'runs'], () => api.get<{ data: Run[] }>('/payroll/runs').then((r) => r.data), { enabled: () => session.can('payroll.view') });
const employees = useApiQuery(['payroll', 'employees'], () => api.get<{ data: Emp[] }>('/payroll/employees').then((r) => r.data));
const empOpen = ref(false);
const empId = ref<string | null>(null);
const openEmp = (id?: string) => { empId.value = id ?? null; empOpen.value = true; };
const t = today(session.timezone);
const { from, to } = monthRange(Number(t.slice(0, 4)), Number(t.slice(5, 7)));
const runOpen = ref(false);
const run = reactive({ name: '', periodStart: from, periodEnd: to, paymentDate: to, currency: session.currency, taxExchangeRate: '' });
function openRun() {
  Object.assign(run, { name: `Payroll ${new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric' }).format(new Date(`${from}T00:00:00Z`))}`, periodStart: from, periodEnd: to, paymentDate: to, currency: session.currency, taxExchangeRate: '' });
  runOpen.value = true;
}
const create = useApiMutation(() => api.post<{ data: Run }>('/payroll/runs', { ...run, taxExchangeRate: run.taxExchangeRate || undefined }), { success: 'Payroll run created', invalidate: [['payroll']], onSuccess: (r) => router.push(`/payroll/runs/${r.data.id}`) });
</script>
<template>
  <div class="page">
    <UiPageHeader title="Payroll" description="Calculate salaries with Cambodian salary tax and NSSF, approve, pay and post to the ledger.">
      <template #actions>
        <UiPermissionGate permission="employees.manage"><UiButton :icon="UserPlus" @click="openEmp()">Add employee</UiButton></UiPermissionGate>
        <UiPermissionGate permission="payroll.manage"><UiButton variant="primary" :icon="Plus" @click="openRun">New payroll run</UiButton></UiPermissionGate>
      </template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[...(session.can('payroll.view') ? [{ key: 'runs', label: 'Payroll runs' }] : []), { key: 'employees', label: 'Employees', count: employees.data.value?.length }]" class="mb" />
    <UiCard v-if="tab === 'runs'" flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Payroll' }, { key: 'period', label: 'Period', hideBelow: 'sm' }, { key: 'status', label: 'Status' }, { key: 'totalGross', label: 'Gross', align: 'right', hideBelow: 'md' }, { key: 'totalNet', label: 'Net pay', align: 'right' }]" :rows="runs.data.value" :loading="runs.isLoading.value" clickable @row-click="(r) => router.push(`/payroll/runs/${r.id}`)">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span><div class="cell-sub mono">{{ row.runNo }}</div></template>
        <template #cell-period="{ row }">{{ formatDate(row.periodStart) }} – {{ formatDate(row.periodEnd) }}</template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /></template>
        <template #cell-totalGross="{ row }">{{ formatMoney(row.totalGross, row.currency) }}</template>
        <template #cell-totalNet="{ row }">{{ formatMoney(row.totalNet, row.currency) }}</template>
        <template #empty><UiEmptyState :icon="BadgeDollarSign" title="No payroll runs yet" description="Add employees, then create a payroll run for the month." /></template>
      </UiDataTable>
    </UiCard>
    <UiCard v-else flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Employee' }, { key: 'position', label: 'Position', hideBelow: 'sm' }, { key: 'taxResidency', label: 'Residency', hideBelow: 'md' }, { key: 'salary', label: 'Salary', align: 'right' }, { key: 'employmentStatus', label: 'Status' }]" :rows="employees.data.value" :loading="employees.isLoading.value" clickable empty-title="No employees yet" @row-click="(e) => openEmp(e.id)">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.firstName }} {{ row.lastName }}</span><div class="cell-sub mono">{{ row.employeeCode }}</div></template>
        <template #cell-taxResidency="{ row }"><span class="muted">{{ row.taxResidency === 'resident' ? 'Resident' : 'Non-resident' }}</span></template>
        <template #cell-salary="{ row }">{{ row.salary ? formatMoney(row.salary, row.currency ?? session.currency) : '—' }}<div v-if="row.salaryType && row.salaryType !== 'monthly'" class="cell-sub">per {{ row.salaryType === 'daily' ? 'day' : 'hour' }}</div></template>
        <template #cell-employmentStatus="{ row }"><UiStatusBadge :status="row.employmentStatus === 'terminated' ? 'inactive' : row.employmentStatus === 'on_leave' ? 'pending' : 'active'" :label="row.employmentStatus.replace('_', ' ')" /></template>
      </UiDataTable>
    </UiCard>
    <EmployeeDrawer v-model:open="empOpen" :employee-id="empId" />
    <UiModal v-model:open="runOpen" title="New payroll run" size="sm">
      <div class="ui-stack">
        <UiFormField label="Name"><template #default="{ id }"><UiTextInput :id="id" v-model="run.name" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Period start"><template #default="{ id }"><UiDatePicker :id="id" v-model="run.periodStart" /></template></UiFormField>
          <UiFormField label="Period end"><template #default="{ id }"><UiDatePicker :id="id" v-model="run.periodEnd" /></template></UiFormField>
          <UiFormField label="Payment date"><template #default="{ id }"><UiDatePicker :id="id" v-model="run.paymentDate" /></template></UiFormField>
          <UiFormField label="Currency"><template #default="{ id }"><UiSelect :id="id" v-model="run.currency" :options="(session.currency === 'KHR' ? ['KHR', 'USD'] : [session.currency]).map((c) => ({ value: c, label: c }))" /></template></UiFormField>
        </div>
        <UiFormField v-if="run.currency !== 'KHR'" label="KHR rate for salary tax" hint="Official GDT rate for the month"><template #default="{ id }"><UiNumberInput :id="id" v-model="run.taxExchangeRate" :decimals="4" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="runOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!run.name || (run.currency !== 'KHR' && !run.taxExchangeRate)" :loading="create.isPending.value" @click="create.mutate(undefined)">Create</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
</style>
