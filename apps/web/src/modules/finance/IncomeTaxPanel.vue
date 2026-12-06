<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Calculator, CheckCircle2, Plus, Scale, Wallet } from 'lucide-vue-next';
import {
  UiAlert, UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiDataTable, UiDatePicker, UiFormField, UiModal, UiNumberInput, UiPermissionGate, UiSelect, UiSkeleton,
  UiStatusBadge, UiSwitch, UiTextarea, UiTextInput, formatDate, formatMoney, formatPercent,
} from '@bms/ui';
import { api } from '@/app/api';
import { today, useCashAccounts, type SourceReference, type VerificationStatus } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import SourceReferencesEditor from './SourceReferencesEditor.vue';

/** Monthly prepayment of tax on income and the annual settlement (Phase 8, F-13). Everything is opt-in and effective-dated. */
type Klass = 'small' | 'medium' | 'large' | 'unregistered';
type Regime = 'self_assessment' | 'exempt_entity';
interface Rule {
  id: string; kind: 'prepayment' | 'minimum_tax'; name: string; rate: string; paymentDueDay: number | null; applicableClasses: Klass[]; applicableRegimes: Regime[];
  creditCarryForwardYears: number | null; creditableAgainstMinimumTax: boolean; effectiveFrom: string; effectiveTo: string | null; legalReference: string | null;
  sourceReferences: SourceReference[]; verificationStatus: VerificationStatus; notes: string | null;
}
interface Exemption { id: string; kind: 'qip_tax_holiday' | 'statutory_exemption'; description: string; reference: string | null; effectiveFrom: string; effectiveTo: string | null; exemptsPrepayment: boolean; exemptsMinimumTax: boolean }
interface Prepayment {
  id: string; periodMonth: string; rate: string; turnoverBase: string; salesNet: string; otherTaxes: string; otherRevenue: string; exemptDays: number; amount: string; dueDate: string;
  status: 'calculated' | 'exempt' | 'recorded' | 'paid'; paymentDate: string | null; paymentReference: string | null;
}
interface Settlement {
  id: string; taxYear: number; turnover: string; taxOnIncome: string; minimumTaxRate: string | null; minimumTax: string; taxDue: string; prepaymentsPaid: string; creditBroughtForward: string;
  creditExpired: string; creditApplied: string; balancePayable: string; creditCarriedForward: string; postingDate: string; notes: string | null;
}
interface Overview {
  profile: { taxpayerClass: Klass; incomeTaxRegime: Regime; prepaymentEnabled: boolean; prepaymentEnabledFrom: string | null; qualifiedInvestmentProject: boolean; qipReference: string | null; subjectToMinimumTax: boolean };
  rules: Rule[]; exemptions: Exemption[]; prepayments: Prepayment[]; settlements: Settlement[];
  credit: { carriedForwardLots: { originYear: number; amount: string }[]; carriedForward: string; prepaymentsSinceLastSettlement: string; expectedPrepaidBalance: string; ledgerPrepaidBalance: string; reconciled: boolean };
  disclaimer: string;
}

const CLASSES: { value: Klass; label: string }[] = [{ value: 'small', label: 'Small' }, { value: 'medium', label: 'Medium' }, { value: 'large', label: 'Large' }, { value: 'unregistered', label: 'Not registered' }];
const REGIMES: { value: Regime; label: string }[] = [{ value: 'self_assessment', label: 'Self-assessment' }, { value: 'exempt_entity', label: 'Exempt entity' }];
const label = <T extends string>(list: { value: T; label: string }[], v: T) => list.find((x) => x.value === v)?.label ?? v;

const session = useSession();
const cur = computed(() => session.currency);
const m = (v: string | null | undefined) => formatMoney(v ?? '0', cur.value);
const now = today(session.timezone);
const canManage = computed(() => session.can('tax.manage'));
const q = useApiQuery(['finance', 'tax', 'income-tax'], () => api.get<{ data: Overview }>('/finance/tax/income-tax').then((r) => r.data));
const d = computed(() => q.data.value);
const invalidate = [['finance', 'tax'], ['finance', 'accounts'], ['finance', 'cash-accounts']];

const monthOf = (date: string) => date.slice(0, 7);
const monthLabel = (date: string) => new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${monthOf(date)}-01T00:00:00Z`));
const previousMonth = (() => { const [y, mo] = now.split('-').map(Number) as [number, number]; return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; })();
const verificationBadge = (s: VerificationStatus) => (s === 'verified' ? { tone: 'success' as const, label: 'verified' } : { tone: 'warning' as const, label: 'pending review' });

// Profile ------------------------------------------------------------------------------------------
const profile = reactive({ incomeTaxRegime: 'self_assessment' as Regime, prepaymentEnabled: false, prepaymentFromMonth: '', qualifiedInvestmentProject: false, qipReference: '', subjectToMinimumTax: false });
watch(() => d.value?.profile, (p) => p && Object.assign(profile, {
  incomeTaxRegime: p.incomeTaxRegime, prepaymentEnabled: p.prepaymentEnabled, prepaymentFromMonth: p.prepaymentEnabledFrom ? monthOf(p.prepaymentEnabledFrom) : '',
  qualifiedInvestmentProject: p.qualifiedInvestmentProject, qipReference: p.qipReference ?? '', subjectToMinimumTax: p.subjectToMinimumTax,
}), { immediate: true });
watch(() => profile.prepaymentEnabled, (on) => { if (on && !profile.prepaymentFromMonth) profile.prepaymentFromMonth = now.slice(0, 7); });
const saveProfile = useApiMutation(() => api.put('/finance/tax/income-tax/profile', {
  incomeTaxRegime: profile.incomeTaxRegime, prepaymentEnabled: profile.prepaymentEnabled, prepaymentEnabledFrom: profile.prepaymentEnabled && profile.prepaymentFromMonth ? `${profile.prepaymentFromMonth}-01` : null,
  qualifiedInvestmentProject: profile.qualifiedInvestmentProject, qipReference: profile.qualifiedInvestmentProject ? profile.qipReference || null : null, subjectToMinimumTax: profile.subjectToMinimumTax,
}), { success: 'Tax on income settings saved', invalidate });

// Prepayments ---------------------------------------------------------------------------------------
const calcMonth = ref(previousMonth);
const calculate = useApiMutation((month: string) => api.post<{ data: Prepayment }>('/finance/tax/income-tax/prepayments', { month }), {
  success: (r) => (r.data.status === 'exempt' ? `${monthLabel(r.data.periodMonth)} is fully exempt` : `${monthLabel(r.data.periodMonth)}: ${m(r.data.amount)} due ${formatDate(r.data.dueDate)}`), invalidate,
});
const record = useApiMutation((p: Prepayment) => api.post<{ data: Prepayment }>(`/finance/tax/income-tax/prepayments/${p.id}/record`, {}), { success: (r) => `Recorded ${m(r.data.amount)} for ${monthLabel(r.data.periodMonth)}`, invalidate });
const cash = useCashAccounts();
const cashOptions = computed(() => (cash.data.value ?? []).filter((a) => a.active && a.currency === cur.value).map((a) => ({ value: a.id, label: a.name })));
const paying = ref<Prepayment | null>(null);
const payForm = reactive({ cashAccountId: null as string | null, paymentDate: now, reference: '' });
function openPay(p: Prepayment) {
  Object.assign(payForm, { cashAccountId: cashOptions.value[0]?.value ?? null, paymentDate: now, reference: '' });
  paying.value = p;
}
const pay = useApiMutation(() => api.post(`/finance/tax/income-tax/prepayments/${paying.value!.id}/payment`, { ...payForm, reference: payForm.reference || null }), { success: 'Payment recorded', invalidate, onSuccess: () => (paying.value = null) });
const isOverdue = (p: Prepayment) => p.status === 'recorded' && p.dueDate < now;
const statusBadge = (p: Prepayment) =>
  isOverdue(p) ? { tone: 'danger' as const, label: 'overdue' }
  : p.status === 'recorded' ? { tone: 'warning' as const, label: 'to pay' }
  : p.status === 'calculated' ? { tone: 'info' as const, label: 'draft' }
  : p.status === 'paid' ? { tone: 'success' as const, label: 'paid' }
  : { tone: 'neutral' as const, label: 'exempt' };

// Rules ---------------------------------------------------------------------------------------------
const ruleOpen = ref(false);
const rule = reactive({ kind: 'prepayment' as Rule['kind'], name: '', rate: '', paymentDueDay: '20', applicableClasses: [] as Klass[], applicableRegimes: [] as Regime[], creditCarryForwardYears: '', creditableAgainstMinimumTax: true, effectiveFrom: '', legalReference: '', notes: '', sourceReferences: [] as SourceReference[] });
function openRule(kind: Rule['kind']) {
  const prev = d.value?.rules.find((r) => r.kind === kind && !r.effectiveTo);
  Object.assign(rule, {
    kind, name: prev?.name ?? (kind === 'prepayment' ? 'Prepayment of tax on income' : 'Minimum tax'), rate: prev ? String(Number(prev.rate)) : '', paymentDueDay: String(prev?.paymentDueDay ?? 20),
    applicableClasses: [...(prev?.applicableClasses ?? ['small', 'medium', 'large'])], applicableRegimes: [...(prev?.applicableRegimes ?? ['self_assessment'])],
    creditCarryForwardYears: typeof prev?.creditCarryForwardYears === 'number' ? String(prev.creditCarryForwardYears) : '', creditableAgainstMinimumTax: prev?.creditableAgainstMinimumTax ?? true,
    effectiveFrom: '', legalReference: prev?.legalReference ?? '', notes: '', sourceReferences: (prev?.sourceReferences ?? []).map((r) => ({ ...r })),
  });
  ruleOpen.value = true;
}
const toggle = <T,>(list: T[], v: T, on: boolean) => { const i = list.indexOf(v); if (on && i < 0) list.push(v); if (!on && i >= 0) list.splice(i, 1); };
const addRule = useApiMutation(() => api.post('/finance/tax/income-tax/rules', {
  kind: rule.kind, name: rule.name, rate: rule.rate, paymentDueDay: rule.kind === 'prepayment' ? Number(rule.paymentDueDay) : null, applicableClasses: rule.applicableClasses, applicableRegimes: rule.applicableRegimes,
  creditCarryForwardYears: rule.creditCarryForwardYears === '' ? null : Number(rule.creditCarryForwardYears), creditableAgainstMinimumTax: rule.creditableAgainstMinimumTax,
  effectiveFrom: rule.effectiveFrom, legalReference: rule.legalReference, notes: rule.notes || null, sourceReferences: rule.sourceReferences.filter((r) => r.title.trim()),
}), { success: 'Rule version added — pending adviser verification', invalidate, onSuccess: () => (ruleOpen.value = false) });

// Exemptions ----------------------------------------------------------------------------------------
const exOpen = ref(false);
const ex = reactive({ kind: 'qip_tax_holiday' as Exemption['kind'], description: '', reference: '', effectiveFrom: '', effectiveTo: null as string | null, exemptsPrepayment: true, exemptsMinimumTax: true });
const openExemption = () => { Object.assign(ex, { kind: 'qip_tax_holiday', description: '', reference: d.value?.profile.qipReference ?? '', effectiveFrom: '', effectiveTo: null, exemptsPrepayment: true, exemptsMinimumTax: true }); exOpen.value = true; };
const addExemption = useApiMutation(() => api.post('/finance/tax/income-tax/exemptions', { ...ex, reference: ex.reference || null }), { success: 'Exemption added', invalidate, onSuccess: () => (exOpen.value = false) });

// Settlement ----------------------------------------------------------------------------------------
const settleOpen = ref(false);
const settle = reactive({ taxYear: String(Number(now.slice(0, 4)) - 1), taxOnIncome: '', postingDate: null as string | null, notes: '' });
const openSettle = () => { Object.assign(settle, { taxYear: String(Number(now.slice(0, 4)) - 1), taxOnIncome: '', postingDate: null, notes: '' }); settleOpen.value = true; };
const doSettle = useApiMutation(() => api.post<{ data: Settlement }>('/finance/tax/income-tax/settlements', { taxYear: Number(settle.taxYear), taxOnIncome: settle.taxOnIncome, postingDate: settle.postingDate ?? undefined, notes: settle.notes || null }), {
  success: (r) => `${r.data.taxYear} settled: ${m(r.data.balancePayable)} payable, ${m(r.data.creditCarriedForward)} credit carried forward`, invalidate, onSuccess: () => (settleOpen.value = false),
});
</script>
<template>
  <UiSkeleton v-if="!d" :lines="8" />
  <div v-else class="ui-stack">
    <UiAlert tone="warning" title="Pending tax-adviser verification">{{ d.disclaimer }}</UiAlert>

    <div class="split">
      <UiCard title="Tax on income settings" description="Prepayment is never switched on automatically. Changes are recorded in the audit log.">
        <form class="ui-stack" @submit.prevent="saveProfile.mutate(undefined)">
          <dl class="kv"><dt>Taxpayer class</dt><dd>{{ label(CLASSES, d.profile.taxpayerClass) }} <span class="subtle">· change it on VAT &amp; profile</span></dd></dl>
          <UiFormField label="Tax regime"><template #default="{ id }"><UiSelect :id="id" v-model="profile.incomeTaxRegime" :options="REGIMES" :disabled="!canManage" /></template></UiFormField>
          <UiSwitch v-model="profile.prepaymentEnabled" :disabled="!canManage" label="Monthly prepayment of tax on income" description="Calculated on the previous month's turnover, due by the configured day of the following month." />
          <UiFormField v-if="profile.prepaymentEnabled" label="First month" required hint="Months before this cannot be calculated."><template #default="{ id }"><UiTextInput :id="id" v-model="profile.prepaymentFromMonth" type="month" :disabled="!canManage" /></template></UiFormField>
          <UiSwitch v-model="profile.qualifiedInvestmentProject" :disabled="!canManage" label="Qualified Investment Project (QIP)" description="Record the tax-holiday dates under Exemptions." />
          <UiFormField v-if="profile.qualifiedInvestmentProject" label="QIP reference"><template #default="{ id }"><UiTextInput :id="id" v-model="profile.qipReference" placeholder="Final registration certificate no." :disabled="!canManage" /></template></UiFormField>
          <UiSwitch v-model="profile.subjectToMinimumTax" :disabled="!canManage" label="Subject to minimum tax" description="Used only in the annual settlement: the tax due is the higher of tax on income and minimum tax." />
          <div v-if="canManage"><UiButton type="submit" variant="primary" :loading="saveProfile.isPending.value" :disabled="profile.prepaymentEnabled && !profile.prepaymentFromMonth">Save settings</UiButton></div>
        </form>
      </UiCard>
      <UiCard title="Prepayment credit" description="Credit available against annual tax on income, and the ledger check.">
        <dl class="kv">
          <dt>Carried forward</dt><dd class="tabular">{{ m(d.credit.carriedForward) }}</dd>
          <template v-for="l in d.credit.carriedForwardLots" :key="l.originYear"><dt class="lot">from {{ l.originYear }}</dt><dd class="tabular subtle">{{ m(l.amount) }}</dd></template>
          <dt>Prepayments since last settlement</dt><dd class="tabular">{{ m(d.credit.prepaymentsSinceLastSettlement) }}</dd>
          <dt>Expected prepaid balance</dt><dd class="tabular"><strong>{{ m(d.credit.expectedPrepaidBalance) }}</strong></dd>
          <dt>Ledger (prepaid tax account)</dt><dd class="tabular">{{ m(d.credit.ledgerPrepaidBalance) }}</dd>
        </dl>
        <p class="reco"><UiStatusBadge :tone="d.credit.reconciled ? 'success' : 'danger'" :label="d.credit.reconciled ? 'reconciled' : 'mismatch'" /> <span class="cell-sub">{{ d.credit.reconciled ? 'Expected balance equals the prepaid tax account.' : 'The prepaid tax account differs from prepayments and carried-forward credit — check manual journals to that account.' }}</span></p>
      </UiCard>
    </div>

    <UiCard title="Monthly prepayments" flush>
      <template #actions>
        <UiPermissionGate permission="tax.manage">
          <div class="toolbar">
            <UiTextInput v-model="calcMonth" type="month" aria-label="Month to calculate" :max="now.slice(0, 7)" />
            <UiButton size="sm" :icon="Calculator" :disabled="!calcMonth || !d.profile.prepaymentEnabled" :loading="calculate.isPending.value" @click="calculate.mutate(calcMonth)">Calculate</UiButton>
          </div>
        </UiPermissionGate>
      </template>
      <UiAlert v-if="!d.profile.prepaymentEnabled" tone="info" class="inset">Prepayment is switched off for this business. Turn it on above once your adviser confirms it applies.</UiAlert>
      <UiDataTable
        :columns="[{ key: 'periodMonth', label: 'Month' }, { key: 'turnoverBase', label: 'Turnover base', align: 'right' }, { key: 'rate', label: 'Rate', align: 'right', hideBelow: 'sm' }, { key: 'amount', label: 'Prepayment', align: 'right' }, { key: 'dueDate', label: 'Due', hideBelow: 'sm' }, { key: 'status', label: 'Status' }, { key: 'act', label: '' }]"
        :rows="d.prepayments" dense empty-title="No months calculated" empty-description="Calculate a month to see its turnover base and prepayment."
      >
        <template #cell-periodMonth="{ row }"><span class="cell-title">{{ monthLabel(row.periodMonth) }}</span><div v-if="row.exemptDays" class="cell-sub">{{ row.exemptDays }} exempt day{{ row.exemptDays === 1 ? '' : 's' }}</div></template>
        <template #cell-turnoverBase="{ row }">
          {{ m(row.turnoverBase) }}
          <div class="cell-sub">sales {{ m(row.salesNet) }}<template v-if="Number(row.otherTaxes)"> · taxes {{ m(row.otherTaxes) }}</template><template v-if="Number(row.otherRevenue)"> · other {{ m(row.otherRevenue) }}</template></div>
        </template>
        <template #cell-rate="{ row }">{{ formatPercent(row.rate, 2) }}</template>
        <template #cell-amount="{ row }"><strong>{{ m(row.amount) }}</strong></template>
        <template #cell-dueDate="{ row }">{{ formatDate(row.dueDate) }}<div v-if="row.paymentDate" class="cell-sub">paid {{ formatDate(row.paymentDate) }}{{ row.paymentReference ? ` · ${row.paymentReference}` : '' }}</div></template>
        <template #cell-status="{ row }"><UiStatusBadge v-bind="statusBadge(row)" /></template>
        <template #cell-act="{ row }">
          <UiPermissionGate permission="tax.manage">
            <div class="toolbar end">
              <template v-if="row.status === 'calculated' || row.status === 'exempt'"><UiButton size="sm" variant="ghost" :loading="calculate.isPending.value && calculate.variables.value === monthOf(row.periodMonth)" @click="calculate.mutate(monthOf(row.periodMonth))">Recalculate</UiButton></template>
              <UiButton v-if="row.status === 'calculated'" size="sm" :icon="CheckCircle2" :loading="record.isPending.value && record.variables.value?.id === row.id" @click="record.mutate(row)">Record</UiButton>
              <UiButton v-if="row.status === 'recorded'" size="sm" variant="primary" :icon="Wallet" @click="openPay(row)">Pay</UiButton>
            </div>
          </UiPermissionGate>
        </template>
      </UiDataTable>
      <p class="cell-sub inset">Recording recalculates from the books and posts Dr prepaid tax on income / Cr prepayment payable at month end; paying clears the payable. Recorded months can no longer be recalculated.</p>
    </UiCard>

    <UiCard title="Rules" description="Effective-dated; a new version ends the previous one. Rates come from here, never from code." flush>
      <template #actions>
        <UiPermissionGate permission="tax.manage"><div class="toolbar"><UiButton size="sm" :icon="Plus" @click="openRule('prepayment')">Prepayment version</UiButton><UiButton size="sm" variant="ghost" :icon="Plus" @click="openRule('minimum_tax')">Minimum tax version</UiButton></div></UiPermissionGate>
      </template>
      <UiDataTable :columns="[{ key: 'name', label: 'Rule' }, { key: 'rate', label: 'Rate', align: 'right' }, { key: 'scope', label: 'Applies to', hideBelow: 'md' }, { key: 'verificationStatus', label: 'Review' }]" :rows="d.rules" dense>
        <template #cell-name="{ row }">
          <span class="cell-title">{{ row.name }}</span>
          <div class="cell-sub">{{ formatDate(row.effectiveFrom) }} – {{ row.effectiveTo ? formatDate(row.effectiveTo) : 'open' }}<template v-if="row.paymentDueDay"> · due day {{ row.paymentDueDay }}</template></div>
          <div class="cell-sub">{{ row.legalReference }}</div>
          <div v-if="row.sourceReferences.length" class="cell-sub sources"><template v-for="(r, i) in row.sourceReferences" :key="i"><a v-if="r.url" :href="r.url" target="_blank" rel="noopener noreferrer">{{ r.reference ?? r.title }}</a><span v-else>{{ r.reference ?? r.title }}</span><span v-if="i < row.sourceReferences.length - 1">, </span></template></div>
        </template>
        <template #cell-rate="{ row }">{{ formatPercent(row.rate, 2) }}</template>
        <template #cell-scope="{ row }">
          <span class="cell-sub">{{ row.applicableClasses.map((c: Klass) => label(CLASSES, c)).join(', ') }} · {{ row.applicableRegimes.map((r: Regime) => label(REGIMES, r)).join(', ') }}</span>
          <div v-if="row.kind === 'prepayment'" class="cell-sub">Credit carried {{ row.creditCarryForwardYears === null ? 'without limit' : `${row.creditCarryForwardYears} year(s)` }}{{ row.creditableAgainstMinimumTax ? '' : ' · not creditable against minimum tax' }}</div>
        </template>
        <template #cell-verificationStatus="{ row }"><UiStatusBadge v-bind="verificationBadge(row.verificationStatus)" /></template>
      </UiDataTable>
    </UiCard>

    <div class="split">
      <UiCard title="Exemptions & tax holidays" description="Exempt days are left out of the prepayment base; a holiday covering the whole year removes minimum tax." flush>
        <template #actions><UiPermissionGate permission="tax.manage"><UiButton size="sm" :icon="Plus" @click="openExemption">Add exemption</UiButton></UiPermissionGate></template>
        <UiDataTable :columns="[{ key: 'description', label: 'Exemption' }, { key: 'period', label: 'Period' }, { key: 'covers', label: 'Exempts' }]" :rows="d.exemptions" dense empty-title="No exemptions">
          <template #cell-description="{ row }"><span class="cell-title">{{ row.description }}</span><div class="cell-sub">{{ row.kind === 'qip_tax_holiday' ? 'QIP tax holiday' : 'Statutory exemption' }}{{ row.reference ? ` · ${row.reference}` : '' }}</div></template>
          <template #cell-period="{ row }">{{ formatDate(row.effectiveFrom) }} – {{ row.effectiveTo ? formatDate(row.effectiveTo) : 'open' }}</template>
          <template #cell-covers="{ row }"><span class="cell-sub">{{ [row.exemptsPrepayment && 'prepayment', row.exemptsMinimumTax && 'minimum tax'].filter(Boolean).join(', ') || '—' }}</span></template>
        </UiDataTable>
      </UiCard>
      <UiCard title="Annual settlements" description="Credits paid prepayments (oldest first) against the year's tax on income." flush>
        <template #actions><UiPermissionGate permission="tax.manage"><UiButton size="sm" :icon="Scale" @click="openSettle">Settle a year</UiButton></UiPermissionGate></template>
        <UiDataTable :columns="[{ key: 'taxYear', label: 'Year' }, { key: 'taxDue', label: 'Tax due', align: 'right' }, { key: 'creditApplied', label: 'Credit used', align: 'right', hideBelow: 'sm' }, { key: 'balancePayable', label: 'Payable', align: 'right' }, { key: 'creditCarriedForward', label: 'Carried fwd', align: 'right', hideBelow: 'md' }]" :rows="d.settlements" dense empty-title="No years settled">
          <template #cell-taxYear="{ row }"><span class="cell-title">{{ row.taxYear }}</span><div class="cell-sub">posted {{ formatDate(row.postingDate) }}</div></template>
          <template #cell-taxDue="{ row }">{{ m(row.taxDue) }}<div class="cell-sub">{{ Number(row.minimumTax) > Number(row.taxOnIncome) ? `minimum tax (ToI ${m(row.taxOnIncome)})` : `tax on income` }}</div></template>
          <template #cell-creditApplied="{ row }">{{ m(row.creditApplied) }}<div v-if="Number(row.creditExpired)" class="cell-sub num-neg">expired {{ m(row.creditExpired) }}</div></template>
          <template #cell-balancePayable="{ row }"><strong>{{ m(row.balancePayable) }}</strong></template>
          <template #cell-creditCarriedForward="{ row }">{{ m(row.creditCarriedForward) }}</template>
        </UiDataTable>
      </UiCard>
    </div>

    <UiModal v-model:open="ruleOpen" :title="rule.kind === 'prepayment' ? 'New prepayment rule version' : 'New minimum tax rule version'" description="The current version ends the day before. Months already recorded keep the rate they used." size="md">
      <div class="ui-stack">
        <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="rule.name" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Rate (%)" required><template #default="{ id }"><UiNumberInput :id="id" v-model="rule.rate" :decimals="4" suffix="%" /></template></UiFormField>
          <UiFormField label="Effective from" required><template #default="{ id }"><UiDatePicker :id="id" v-model="rule.effectiveFrom" /></template></UiFormField>
          <UiFormField v-if="rule.kind === 'prepayment'" label="Payment due day" hint="Day of the following month (1–28)"><template #default="{ id }"><UiNumberInput :id="id" v-model="rule.paymentDueDay" :decimals="0" :min="1" /></template></UiFormField>
          <UiFormField v-if="rule.kind === 'prepayment'" label="Credit carry-forward (years)" hint="Blank = no limit"><template #default="{ id }"><UiNumberInput :id="id" v-model="rule.creditCarryForwardYears" :decimals="0" /></template></UiFormField>
        </div>
        <fieldset class="checks"><legend>Taxpayer classes</legend><UiCheckbox v-for="c in CLASSES" :key="c.value" :model-value="rule.applicableClasses.includes(c.value)" :label="c.label" @update:model-value="(on: boolean) => toggle(rule.applicableClasses, c.value, on)" /></fieldset>
        <fieldset class="checks"><legend>Regimes</legend><UiCheckbox v-for="r in REGIMES" :key="r.value" :model-value="rule.applicableRegimes.includes(r.value)" :label="r.label" @update:model-value="(on: boolean) => toggle(rule.applicableRegimes, r.value, on)" /></fieldset>
        <UiCheckbox v-if="rule.kind === 'prepayment'" v-model="rule.creditableAgainstMinimumTax" label="Prepayments can be credited against minimum tax" />
        <UiFormField label="Legal reference" required><template #default="{ id }"><UiTextInput :id="id" v-model="rule.legalReference" placeholder="Law on Taxation 2023, Art. …" /></template></UiFormField>
        <SourceReferencesEditor v-model="rule.sourceReferences" />
        <UiFormField label="Notes"><template #default="{ id }"><UiTextarea :id="id" v-model="rule.notes" :rows="2" /></template></UiFormField>
      </div>
      <template #footer>
        <UiButton @click="ruleOpen = false">Cancel</UiButton>
        <UiButton variant="primary" :disabled="!rule.name || rule.rate === '' || !rule.effectiveFrom || !rule.legalReference || !rule.applicableClasses.length || !rule.applicableRegimes.length || (rule.kind === 'prepayment' && !(Number(rule.paymentDueDay) >= 1 && Number(rule.paymentDueDay) <= 28))" :loading="addRule.isPending.value" @click="addRule.mutate(undefined)">Add version</UiButton>
      </template>
    </UiModal>

    <UiModal v-model:open="exOpen" title="Add exemption" description="Cannot reach back over months already recorded." size="md">
      <div class="ui-stack">
        <UiFormField label="Kind"><template #default="{ id }"><UiSelect :id="id" v-model="ex.kind" :options="[{ value: 'qip_tax_holiday', label: 'QIP tax holiday' }, { value: 'statutory_exemption', label: 'Statutory exemption' }]" /></template></UiFormField>
        <UiFormField label="Description" required><template #default="{ id }"><UiTextInput :id="id" v-model="ex.description" placeholder="Tax holiday under the final registration certificate" /></template></UiFormField>
        <UiFormField label="Reference"><template #default="{ id }"><UiTextInput :id="id" v-model="ex.reference" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="From" required><template #default="{ id }"><UiDatePicker :id="id" v-model="ex.effectiveFrom" /></template></UiFormField>
          <UiFormField label="To (inclusive)" hint="Blank = open-ended"><template #default="{ id }"><UiDatePicker :id="id" v-model="ex.effectiveTo" :min="ex.effectiveFrom || undefined" /></template></UiFormField>
        </div>
        <UiCheckbox v-model="ex.exemptsPrepayment" label="Exempts monthly prepayment" />
        <UiCheckbox v-model="ex.exemptsMinimumTax" label="Exempts minimum tax" />
      </div>
      <template #footer><UiButton @click="exOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!ex.description || !ex.effectiveFrom || (!ex.exemptsPrepayment && !ex.exemptsMinimumTax)" :loading="addExemption.isPending.value" @click="addExemption.mutate(undefined)">Add</UiButton></template>
    </UiModal>

    <UiModal :open="!!paying" :title="paying ? `Pay prepayment for ${monthLabel(paying.periodMonth)}` : ''" :description="paying ? `${m(paying.amount)} due ${formatDate(paying.dueDate)}` : ''" size="sm" @update:open="(v) => !v && (paying = null)">
      <div class="ui-stack">
        <UiFormField label="Pay from" :hint="`${cur} accounts only`"><template #default="{ id }"><UiSelect :id="id" v-model="payForm.cashAccountId" :options="cashOptions" placeholder="Choose" /></template></UiFormField>
        <UiFormField label="Payment date"><template #default="{ id }"><UiDatePicker :id="id" v-model="payForm.paymentDate" /></template></UiFormField>
        <UiFormField label="Reference"><template #default="{ id }"><UiTextInput :id="id" v-model="payForm.reference" placeholder="GDT receipt no." /></template></UiFormField>
        <UiAlert v-if="paying && payForm.paymentDate > paying.dueDate" tone="warning">This is after the due date; the late payment is noted in the audit log.</UiAlert>
      </div>
      <template #footer><UiButton @click="paying = null">Cancel</UiButton><UiButton variant="primary" :disabled="!payForm.cashAccountId || !payForm.paymentDate" :loading="pay.isPending.value" @click="pay.mutate(undefined)">Record payment</UiButton></template>
    </UiModal>

    <UiModal v-model:open="settleOpen" title="Settle a tax year" description="Every month of the year must be recorded and paid first. This posts the year's tax expense and cannot be undone." size="sm">
      <div class="ui-stack">
        <UiFormField label="Tax year"><template #default="{ id }"><UiNumberInput :id="id" v-model="settle.taxYear" :decimals="0" /></template></UiFormField>
        <UiFormField label="Tax on income for the year" required hint="From the annual return prepared with your adviser."><template #default="{ id }"><UiCurrencyInput :id="id" v-model="settle.taxOnIncome" :currency="cur" /></template></UiFormField>
        <UiFormField label="Posting date" hint="Blank = 31 December of the tax year"><template #default="{ id }"><UiDatePicker :id="id" v-model="settle.postingDate" /></template></UiFormField>
        <UiFormField label="Notes"><template #default="{ id }"><UiTextarea :id="id" v-model="settle.notes" :rows="2" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="settleOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!settle.taxYear || settle.taxOnIncome === ''" :loading="doSettle.isPending.value" @click="doSettle.mutate(undefined)">Settle year</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.reco { margin-top: var(--space-3); }
.lot { padding-left: var(--space-3); color: var(--text-muted); }
.inset { margin: var(--space-3) var(--space-4); }
.end { justify-content: flex-end; }
.sources a { color: var(--primary-text); }
.checks { border: 0; padding: 0; margin: 0; display: flex; flex-wrap: wrap; gap: var(--space-2) var(--space-4); }
.checks legend { font-size: var(--text-sm); font-weight: var(--weight-medium); margin-bottom: var(--space-2); width: 100%; }
</style>
