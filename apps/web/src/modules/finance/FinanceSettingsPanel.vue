<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { Save } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiFormField, UiSelect, UiSkeleton } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

/** Business-level accounting policies: inventory costing method, fiscal year, cash variance approval, expense self-approval. */
interface FinanceSettings {
  costingMethod: string; costingMethods: { method: string; label: string; description: string }[]; costingMethodLocked: boolean;
  fiscalYearStartMonth: number; cashVarianceApprovalThreshold: string; expenseSelfApprovalLimit: string; booksStartDate: string | null;
}
const session = useSession();
const canEdit = computed(() => session.can('accounts.manage'));
const q = useApiQuery(['finance', 'settings'], () => api.get<{ data: FinanceSettings }>('/finance/settings').then((r) => r.data));
const form = reactive({ costingMethod: 'weighted_average', fiscalYearStartMonth: 1, cashVarianceApprovalThreshold: '0', expenseSelfApprovalLimit: '0' });
watch(() => q.data.value, (s) => s && Object.assign(form, { costingMethod: s.costingMethod, fiscalYearStartMonth: s.fiscalYearStartMonth, cashVarianceApprovalThreshold: s.cashVarianceApprovalThreshold, expenseSelfApprovalLimit: s.expenseSelfApprovalLimit }), { immediate: true });
const months = Array.from({ length: 12 }, (_, i) => ({ value: i + 1, label: new Intl.DateTimeFormat('en', { month: 'long' }).format(new Date(2026, i, 1)) }));
const method = computed(() => q.data.value?.costingMethods.find((m) => m.method === form.costingMethod));
const save = useApiMutation(() => api.patch('/finance/settings', { ...form }), { success: 'Accounting policies saved', invalidate: [['finance', 'settings']] });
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
      <UiFormField label="Largest own expense staff may approve" hint="Above this amount, an expense must be approved by someone other than the person who entered it. 0 = always a second person. The owner can always approve; self-approvals are flagged in the audit log.">
        <template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.expenseSelfApprovalLimit" :currency="session.currency" :disabled="!canEdit" /></template>
      </UiFormField>
      <div v-if="canEdit"><UiButton type="submit" variant="primary" :icon="Save" :loading="save.isPending.value">Save policies</UiButton></div>
    </form>
  </UiCard>
</template>
<style scoped>
.policies { max-width: 560px; }
</style>
