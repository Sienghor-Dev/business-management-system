<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { Save } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiFormField, UiSelect, UiSkeleton, UiSwitch } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

/** Business-level accounting policies: inventory costing method, fiscal year, cash variance approval, expense approval policy. */
interface FinanceSettings {
  costingMethod: string; costingMethods: { method: string; label: string; description: string }[]; costingMethodLocked: boolean;
  fiscalYearStartMonth: number; cashVarianceApprovalThreshold: string; expenseSelfApprovalLimit: string; booksStartDate: string | null;
  selfApprovalPolicy: 'allowed' | 'sole_approver_only'; expenseSecondApprovalThreshold: string | null;
}
const session = useSession();
const canEdit = computed(() => session.can('accounts.manage'));
const q = useApiQuery(['finance', 'settings'], () => api.get<{ data: FinanceSettings }>('/finance/settings').then((r) => r.data));
const form = reactive({ costingMethod: 'weighted_average', fiscalYearStartMonth: 1, cashVarianceApprovalThreshold: '0', expenseSelfApprovalLimit: '0', selfApprovalPolicy: 'allowed' as FinanceSettings['selfApprovalPolicy'], secondApproval: false, expenseSecondApprovalThreshold: '' });
/** Stored money has 4 decimals ("500000.0000"); show it the way it was typed. */
const amount = (v: string) => String(Number(v));
watch(() => q.data.value, (s) => s && Object.assign(form, {
  costingMethod: s.costingMethod, fiscalYearStartMonth: s.fiscalYearStartMonth, cashVarianceApprovalThreshold: amount(s.cashVarianceApprovalThreshold), expenseSelfApprovalLimit: amount(s.expenseSelfApprovalLimit),
  selfApprovalPolicy: s.selfApprovalPolicy, secondApproval: s.expenseSecondApprovalThreshold !== null, expenseSecondApprovalThreshold: s.expenseSecondApprovalThreshold === null ? '' : amount(s.expenseSecondApprovalThreshold),
}), { immediate: true });
const POLICIES = [
  { value: 'allowed' as const, label: 'Allowed within the limits below', description: 'The owner can always approve their own expenses; staff up to the limit below.' },
  { value: 'sole_approver_only' as const, label: 'Only when nobody else can approve', description: 'Self-approval is refused while another person can approve; a sole owner can still approve their own.' },
];
const secondInvalid = computed(() => form.secondApproval && !(Number(form.expenseSecondApprovalThreshold) > 0));
/** Only complain once something was typed; an empty field just keeps Save disabled. */
const secondError = computed(() => (secondInvalid.value && form.expenseSecondApprovalThreshold !== '' ? 'Enter an amount above 0' : undefined));
const months = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2026, i, 1)) }));
const method = computed(() => q.data.value?.costingMethods.find((m) => m.method === form.costingMethod));
const save = useApiMutation(() => {
  const { secondApproval, expenseSecondApprovalThreshold, ...rest } = form;
  return api.patch('/finance/settings', { ...rest, expenseSecondApprovalThreshold: secondApproval ? expenseSecondApprovalThreshold : null });
}, { success: 'Accounting policies saved', invalidate: [['finance', 'settings']] });
</script>
<template>
  <UiCard title="Accounting policies" description="Applied to every posting in this business. Changes are recorded in the audit log.">
    <UiSkeleton v-if="q.isLoading.value" :lines="4" />
    <form v-else-if="q.data.value" class="ui-stack policies" @submit.prevent="save.mutate(undefined)">
      <UiFormField label="Inventory costing method" :hint="method?.description">
        <template #default="{ id }">
          <UiSelect :id="id" v-model="form.costingMethod" :options="q.data.value.costingMethods.map((m) => ({ value: m.method, label: m.label }))" :disabled="!canEdit || q.data.value.costingMethodLocked" />
        </template>
      </UiFormField>
      <UiAlert v-if="q.data.value.costingMethodLocked" tone="info">The costing method is fixed because stock has already been valued with it; changing it would make past cost of goods sold inconsistent.</UiAlert>
      <UiFormField label="Fiscal year starts in"><template #default="{ id }"><UiSelect :id="id" v-model.number="form.fiscalYearStartMonth" :options="months" :disabled="!canEdit" /></template></UiFormField>
      <UiFormField label="Cash variance needing manager approval" hint="Register closings with a larger over/short need a second person to approve. 0 = every variance.">
        <template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.cashVarianceApprovalThreshold" :currency="session.currency" :disabled="!canEdit" /></template>
      </UiFormField>
      <h3 class="group">Expense approval</h3>
      <UiFormField label="Approving your own expenses" :hint="POLICIES.find((p) => p.value === form.selfApprovalPolicy)?.description">
        <template #default="{ id }"><UiSelect :id="id" v-model="form.selfApprovalPolicy" :options="POLICIES" :disabled="!canEdit" /></template>
      </UiFormField>
      <UiFormField v-if="form.selfApprovalPolicy === 'allowed'" label="Largest own expense staff may approve" hint="Above this amount, an expense must be approved by someone other than the person who entered it. 0 = always a second person. Self-approvals are flagged on the expense and in the audit log.">
        <template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.expenseSelfApprovalLimit" :currency="session.currency" :disabled="!canEdit" /></template>
      </UiFormField>
      <UiSwitch v-model="form.secondApproval" :disabled="!canEdit" label="Require a second approver for large expenses" description="Two different people approve at or above the amount. If nobody else can approve, the second approval is waived and recorded." />
      <UiFormField v-if="form.secondApproval" label="Second approval from" required :error="secondError">
        <template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.expenseSecondApprovalThreshold" :currency="session.currency" :disabled="!canEdit" /></template>
      </UiFormField>
      <div v-if="canEdit"><UiButton type="submit" variant="primary" :icon="Save" :disabled="secondInvalid" :loading="save.isPending.value">Save policies</UiButton></div>
    </form>
  </UiCard>
</template>
<style scoped>
.policies { max-width: 560px; }
.group { font-size: var(--text-sm); font-weight: var(--weight-semibold); margin-top: var(--space-3); padding-top: var(--space-4); border-top: 1px solid var(--border); }
</style>
