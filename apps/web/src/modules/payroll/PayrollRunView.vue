<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Ban, Calculator, CheckCircle2, FileText, Save, Wallet } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiSkeleton, UiStatusBadge, formatDate, formatMoney, useConfirm } from '@bms/ui';
import { add } from '@bms/shared';
import { api, errorMessage } from '@/app/api';
import { useCashAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface Payslip { id: string; employeeId: string; payslipNo: string; employeeSnapshot: { name: string; code: string; position: string | null }; grossEarnings: string; salaryTax: string; employeeContributions: string; loanRepayments: string; otherDeductions: string; netPay: string }
interface Run { id: string; runNo: string; name: string; periodStart: string; periodEnd: string; paymentDate: string; status: string; currency: string; totalGross: string; totalDeductions: string; totalTax: string; totalNet: string; totalEmployerContributions: string; payslips: Payslip[]; inputs: { employeeId: string; inputType: string; componentId: string | null; amount: string | null; quantity: string | null }[] }
const route = useRoute();
const router = useRouter();
const session = useSession();
const confirm = useConfirm();
const id = computed(() => route.params.id as string);
const q = useApiQuery(computed(() => ['payroll', 'run', id.value]), () => api.get<{ data: Run }>(`/payroll/runs/${id.value}`).then((r) => r.data));
const r = computed(() => q.data.value);
const employees = useApiQuery(['payroll', 'employees'], () => api.get<{ data: { id: string; employeeCode: string; firstName: string; lastName: string; employmentStatus: string }[] }>('/payroll/employees').then((x) => x.data));
const components = useApiQuery(['payroll', 'components'], () => api.get<{ data: { id: string; code: string; name: string; componentType: string; active: boolean }[] }>('/payroll/components').then((x) => x.data));
const cash = useCashAccounts();
const editable = computed(() => r.value && ['draft', 'calculated'].includes(r.value.status));
const money = (v: string | null | undefined) => formatMoney(v, r.value?.currency ?? session.currency);

// Inputs grid: absence days, overtime hours, one-off bonus/allowance/deduction.
const grid = reactive<Record<string, { absence: string; overtime: string; componentId: string | null; amount: string }>>({});
watch([r, employees.data], () => {
  if (!r.value || !employees.data.value) return;
  for (const e of employees.data.value.filter((x) => x.employmentStatus !== 'terminated')) {
    const mine = r.value.inputs.filter((i) => i.employeeId === e.id);
    const comp = mine.find((i) => i.inputType === 'component');
    grid[e.id] = {
      absence: String(Number(mine.find((i) => i.inputType === 'absence_days')?.quantity ?? 0) || ''),
      overtime: String(Number(mine.find((i) => i.inputType === 'overtime_hours')?.quantity ?? 0) || ''),
      componentId: comp?.componentId ?? null,
      amount: comp?.amount ? String(Number(comp.amount)) : '',
    };
  }
}, { immediate: true });
const inv = [['payroll'], ['finance']];
const saveInputs = useApiMutation(() => api.put(`/payroll/runs/${id.value}/inputs`, {
  inputs: Object.entries(grid).flatMap(([employeeId, g]) => [
    ...(Number(g.absence) > 0 ? [{ employeeId, inputType: 'absence_days', quantity: g.absence }] : []),
    ...(Number(g.overtime) > 0 ? [{ employeeId, inputType: 'overtime_hours', quantity: g.overtime }] : []),
    ...(g.componentId && Number(g.amount) > 0 ? [{ employeeId, inputType: 'component', componentId: g.componentId, amount: g.amount }] : []),
  ]),
}), { success: 'Inputs saved', invalidate: inv });
const calculate = useApiMutation(async () => {
  await saveInputs.mutateAsync(undefined);
  return api.post(`/payroll/runs/${id.value}/calculate`);
}, { success: 'Payroll calculated', invalidate: inv });
const approve = useApiMutation(() => api.post(`/payroll/runs/${id.value}/approve`), { success: 'Payroll approved and posted', invalidate: inv });
async function onApprove() {
  const c = await confirm({ title: 'Approve this payroll?', message: `Payslips become final and the salary expense, taxes and NSSF (${money(r.value?.totalTax)} tax) are posted to the ledger.`, confirmLabel: 'Approve' });
  if (c.confirmed) approve.mutate(undefined);
}
const payOpen = ref(false);
const payFrom = ref<string | null>(null);
const pay = useApiMutation(() => api.post(`/payroll/runs/${id.value}/pay`, { cashAccountId: payFrom.value }), { success: 'Salaries paid', invalidate: inv, onSuccess: () => (payOpen.value = false) });
const cancel = useApiMutation(() => api.post(`/payroll/runs/${id.value}/cancel`), { success: 'Payroll cancelled', invalidate: inv });
const empName = (eid: string) => { const e = employees.data.value?.find((x) => x.id === eid); return e ? `${e.firstName} ${e.lastName}` : ''; };
const oneOff = computed(() => (components.data.value ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name })));
</script>
<template>
  <div class="page">
    <template v-if="r">
      <UiPageHeader :title="r.name" :description="`${r.runNo} · ${formatDate(r.periodStart)} – ${formatDate(r.periodEnd)} · pay date ${formatDate(r.paymentDate)}`" :breadcrumbs="[{ label: 'Payroll', to: '/payroll' }, { label: r.runNo }]">
        <template #badge><UiStatusBadge :status="r.status" /></template>
        <template #actions>
          <UiPermissionGate permission="payroll.manage"><template v-if="editable"><UiButton :icon="Ban" @click="cancel.mutate(undefined)">Cancel run</UiButton><UiButton :icon="Save" :loading="saveInputs.isPending.value" @click="saveInputs.mutate(undefined)">Save inputs</UiButton><UiButton :variant="r.status === 'draft' ? 'primary' : 'secondary'" :icon="Calculator" :loading="calculate.isPending.value" @click="calculate.mutate(undefined)">Calculate</UiButton></template></UiPermissionGate>
          <UiPermissionGate permission="payroll.approve"><UiButton v-if="r.status === 'calculated'" variant="primary" :icon="CheckCircle2" :loading="approve.isPending.value" @click="onApprove">Approve</UiButton></UiPermissionGate>
          <UiPermissionGate permission="payroll.pay"><UiButton v-if="r.status === 'approved'" variant="primary" :icon="Wallet" @click="payFrom = cash.data.value?.find((a) => a.accountKind === 'bank')?.id ?? null; payOpen = true">Pay salaries</UiButton></UiPermissionGate>
        </template>
      </UiPageHeader>
      <UiAlert v-if="calculate.error.value" tone="danger" class="mb">{{ errorMessage(calculate.error.value) }}</UiAlert>
      <section v-if="r.status !== 'draft'" class="metrics">
        <div class="ui-card fact"><span class="muted">Gross pay</span><strong>{{ money(r.totalGross) }}</strong></div>
        <div class="ui-card fact"><span class="muted">Salary tax</span><strong>{{ money(r.totalTax) }}</strong></div>
        <div class="ui-card fact"><span class="muted">Employee deductions</span><strong>{{ money(r.totalDeductions) }}</strong></div>
        <div class="ui-card fact"><span class="muted">Employer cost (NSSF, FBT)</span><strong>{{ money(r.totalEmployerContributions) }}</strong></div>
        <div class="ui-card fact primary"><span>Net pay</span><strong>{{ money(r.totalNet) }}</strong></div>
      </section>
      <UiCard v-if="editable" title="Inputs for this period" description="Absences reduce monthly salaries pro rata; overtime is paid at 150%." flush class="mb">
        <div v-for="(g, eid) in grid" :key="eid" class="input-row">
          <span class="cell-title">{{ empName(String(eid)) }}</span>
          <UiNumberInput v-model="g.absence" :decimals="2" suffix="days off" aria-label="Absence days" />
          <UiNumberInput v-model="g.overtime" :decimals="2" suffix="OT hours" aria-label="Overtime hours" />
          <UiSelect v-model="g.componentId" :options="oneOff" placeholder="One-off item" aria-label="One-off component" />
          <UiCurrencyInput v-model="g.amount" :currency="r.currency" aria-label="Amount" />
        </div>
      </UiCard>
      <UiCard title="Payslips" flush>
        <UiDataTable :columns="[{ key: 'employee', label: 'Employee' }, { key: 'grossEarnings', label: 'Gross', align: 'right' }, { key: 'salaryTax', label: 'Tax', align: 'right', hideBelow: 'sm' }, { key: 'deductions', label: 'Deductions', align: 'right', hideBelow: 'md' }, { key: 'netPay', label: 'Net pay', align: 'right' }, { key: 'slip', label: '', width: '60px' }]" :rows="r.payslips" dense :empty-title="r.status === 'draft' ? 'Not calculated yet' : 'No payslips'" empty-description="Enter inputs, then calculate.">
          <template #cell-employee="{ row }"><span class="cell-title">{{ row.employeeSnapshot.name }}</span><div class="cell-sub">{{ row.employeeSnapshot.code }}{{ row.employeeSnapshot.position ? ` · ${row.employeeSnapshot.position}` : '' }}</div></template>
          <template #cell-grossEarnings="{ row }">{{ money(row.grossEarnings) }}</template>
          <template #cell-salaryTax="{ row }">{{ money(row.salaryTax) }}</template>
          <template #cell-deductions="{ row }">{{ money(add(row.employeeContributions, row.loanRepayments, row.otherDeductions).toFixed(4)) }}</template>
          <template #cell-netPay="{ row }"><strong>{{ money(row.netPay) }}</strong></template>
          <template #cell-slip="{ row }"><UiButton size="sm" variant="ghost" icon-only :icon="FileText" label="Payslip" @click="router.push(`/payroll/runs/${r.id}/payslips/${row.id}`)" /></template>
        </UiDataTable>
      </UiCard>
      <UiModal v-model:open="payOpen" title="Pay salaries" :description="`Net pay ${money(r.totalNet)}`" size="sm">
        <UiSelect v-model="payFrom" :options="cash.options.value" placeholder="Pay from" aria-label="Pay from" />
        <template #footer><UiButton @click="payOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!payFrom" :loading="pay.isPending.value" @click="pay.mutate(undefined)">Record payment</UiButton></template>
      </UiModal>
    </template>
    <UiSkeleton v-else height="400px" />
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.fact { padding: var(--space-4) var(--space-5); display: flex; flex-direction: column; gap: 4px; }
.fact strong { font-size: var(--text-xl); letter-spacing: -0.02em; font-variant-numeric: tabular-nums; }
.fact.primary { background: var(--primary); color: var(--on-primary); border-color: transparent; }
.input-row { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 1fr) minmax(0, 1fr) minmax(0, 1.3fr) minmax(0, 1fr); gap: var(--space-2); align-items: center; padding: var(--space-2) var(--space-4); border-bottom: 1px solid var(--border); }
@media (max-width: 900px) { .input-row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); } }
</style>
