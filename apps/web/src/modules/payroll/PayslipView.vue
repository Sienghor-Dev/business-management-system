<script setup lang="ts">
import { computed } from 'vue';
import { useRoute } from 'vue-router';
import { FileDown, Printer } from 'lucide-vue-next';
import { UiSkeleton, formatDate, formatMoney, formatQuantity } from '@bms/ui';
import { add } from '@bms/shared';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';

interface Slip { payslipNo: string; employeeSnapshot: { name: string; code: string; position: string | null; department: string | null; residency: string; dependents: number; nssfNumber: string | null; bankName: string | null; bankAccountNumber: string | null }; salaryType: string; baseRate: string; absenceDays: string; overtimeHours: string; baseSalary: string; absenceDeduction: string; grossEarnings: string; taxableSalary: string; taxBaseKhr: string; salaryTax: string; fringeBenefits: string; employeeContributions: string; loanRepayments: string; otherDeductions: string; reimbursements: string; netPay: string; items: { code: string; name: string; itemType: string; amount: string }[]; run: { runNo: string; name: string; periodStart: string; periodEnd: string; paymentDate: string; currency: string; status: string }; organization: { name: string; legalName: string | null; taxId: string | null; address: string | null } }
const route = useRoute();
const q = useApiQuery(computed(() => ['payroll', 'payslip', route.params.payslipId]), () => api.get<{ data: Slip }>(`/payroll/runs/${route.params.id}/payslips/${route.params.payslipId}`).then((r) => r.data));
const s = computed(() => q.data.value);
const m = (v: string) => formatMoney(v, s.value?.run.currency);
const earnings = computed(() => s.value?.items.filter((i) => i.itemType === 'earning' && Number(i.amount)) ?? []);
const deductions = computed(() => s.value?.items.filter((i) => ['deduction', 'tax', 'employee_contribution', 'loan_repayment'].includes(i.itemType)) ?? []);
const employer = computed(() => s.value?.items.filter((i) => i.itemType === 'employer_contribution') ?? []);
const print = () => window.print();
</script>
<template>
  <div class="slip-page">
    <div class="no-print bar">
      <button type="button" class="ui-btn" @click="print"><Printer /> Print</button>
      <button type="button" class="ui-btn ui-btn--primary" @click="api.download(`/payroll/runs/${route.params.id}/payslips/${route.params.payslipId}`, { format: 'pdf' }, `payslip-${q.data.value?.payslipNo ?? 'download'}.pdf`)"><FileDown /> Download PDF</button>
    </div>
    <article v-if="s" class="slip">
      <header class="slip__head">
        <div><h1>{{ s.organization.legalName ?? s.organization.name }}</h1><p class="muted">{{ s.organization.address }}<template v-if="s.organization.taxId"> · VATTIN {{ s.organization.taxId }}</template></p></div>
        <div class="right"><h2>Payslip</h2><p class="mono">{{ s.payslipNo }}</p><p class="muted">{{ formatDate(s.run.periodStart) }} – {{ formatDate(s.run.periodEnd) }}</p></div>
      </header>
      <section class="slip__emp">
        <div><span class="muted">Employee</span><strong>{{ s.employeeSnapshot.name }}</strong><span>{{ s.employeeSnapshot.code }}{{ s.employeeSnapshot.position ? ` · ${s.employeeSnapshot.position}` : '' }}</span></div>
        <div><span class="muted">Tax status</span><strong>{{ s.employeeSnapshot.residency === 'resident' ? 'Resident' : 'Non-resident' }}</strong><span>{{ s.employeeSnapshot.dependents }} dependent(s){{ s.employeeSnapshot.nssfNumber ? ` · NSSF ${s.employeeSnapshot.nssfNumber}` : '' }}</span></div>
        <div><span class="muted">Payment</span><strong>{{ formatDate(s.run.paymentDate) }}</strong><span>{{ s.employeeSnapshot.bankName ?? 'Cash' }} {{ s.employeeSnapshot.bankAccountNumber ?? '' }}</span></div>
      </section>
      <div class="slip__cols">
        <section>
          <h3>Earnings</h3>
          <div class="row"><span>Basic salary<span v-if="s.salaryType !== 'monthly'" class="muted"> ({{ s.salaryType }})</span></span><span>{{ m(s.baseSalary) }}</span></div>
          <div v-if="Number(s.absenceDeduction)" class="row"><span>Absence ({{ formatQuantity(s.absenceDays) }} days)</span><span>−{{ m(s.absenceDeduction) }}</span></div>
          <div v-for="i in earnings" :key="i.code + i.name" class="row"><span>{{ i.name }}</span><span>{{ m(i.amount) }}</span></div>
          <div class="row total"><span>Gross pay</span><span>{{ m(s.grossEarnings) }}</span></div>
        </section>
        <section>
          <h3>Deductions</h3>
          <div v-for="i in deductions" :key="i.code + i.name" class="row"><span>{{ i.name }}</span><span>{{ m(i.amount) }}</span></div>
          <div v-if="!deductions.length" class="row muted"><span>None</span><span /></div>
          <div class="row total"><span>Total deductions</span><span>{{ m(add(s.salaryTax, s.employeeContributions, s.loanRepayments, s.otherDeductions).toFixed(4)) }}</span></div>
        </section>
      </div>
      <div class="slip__net"><span>Net pay</span><strong>{{ m(s.netPay) }}</strong></div>
      <footer class="slip__foot">
        <p>Taxable salary {{ m(s.taxableSalary) }} · tax base {{ formatMoney(s.taxBaseKhr, 'KHR') }}<template v-if="Number(s.fringeBenefits)"> · fringe benefits {{ m(s.fringeBenefits) }}</template></p>
        <p v-if="employer.length">Employer contributions (not deducted): <template v-for="(e, k) in employer" :key="k">{{ e.name }} {{ m(e.amount) }}{{ k < employer.length - 1 ? '; ' : '' }}</template></p>
        <p v-if="s.run.status !== 'approved' && s.run.status !== 'paid'" class="draft">DRAFT — not yet approved</p>
      </footer>
    </article>
    <UiSkeleton v-else height="600px" />
  </div>
</template>
<style scoped>
.slip-page { padding: var(--space-8) var(--space-4); }
.bar { display: flex; justify-content: center; gap: var(--space-2); margin-bottom: var(--space-4); }
.slip { max-width: 780px; margin: 0 auto; background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-8); }
.slip__head { display: flex; justify-content: space-between; gap: var(--space-4); padding-bottom: var(--space-4); border-bottom: 2px solid var(--text); }
.slip__head h1 { font-size: var(--text-lg); }
.slip__head h2 { font-size: var(--text-xl); }
.right { text-align: right; }
.slip__emp { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-4); padding: var(--space-4) 0; border-bottom: 1px solid var(--border); }
.slip__emp div { display: flex; flex-direction: column; font-size: var(--text-sm); }
.slip__cols { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: var(--space-6); padding: var(--space-4) 0; }
.slip__cols h3 { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-muted); margin-bottom: var(--space-2); }
.row { display: flex; justify-content: space-between; gap: var(--space-3); padding: 5px 0; border-bottom: 1px dashed var(--border); font-variant-numeric: tabular-nums; }
.row.total { font-weight: var(--weight-semibold); border-bottom: 1px solid var(--text); }
.slip__net { display: flex; justify-content: space-between; align-items: center; padding: var(--space-4) var(--space-5); border-radius: var(--radius-md); background: var(--primary-soft); color: var(--primary-text); }
.slip__net strong { font-size: var(--text-2xl); font-variant-numeric: tabular-nums; }
.slip__foot { margin-top: var(--space-4); font-size: var(--text-xs); color: var(--text-muted); display: flex; flex-direction: column; gap: 4px; }
.draft { color: var(--danger-text); font-weight: var(--weight-bold); }
@media print { .slip-page { padding: 0; } .slip { border: 0; padding: 0; max-width: none; } }
@media (max-width: 640px) { .slip__emp, .slip__cols { grid-template-columns: minmax(0, 1fr); } }
</style>
