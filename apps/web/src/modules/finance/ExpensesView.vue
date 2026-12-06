<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Ban, Check, Plus, Repeat, Wallet, X } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiDataTable, UiDatePicker, UiDrawer, UiEmptyState, UiFilterPanel, UiFormField, UiModal, UiPageHeader, UiPagination, UiPermissionGate, UiSearchInput, UiSelect, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, formatDate, formatMoney, useConfirm } from '@bms/ui';
import { api, type Paged } from '@/app/api';
import { today, useAccounts, useCashAccounts, useSuppliers, useTax } from '@/app/finance';
import AttachmentList from '@/components/AttachmentList.vue';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface ExpenseRow { id: string; expenseNo: string; expenseDate: string; dueDate: string | null; description: string; status: string; paymentStatus: string; currency: string; total: string; balanceDue: string; categoryName: string; payee: string | null }
interface Expense extends ExpenseRow { categoryId: string; supplierId: string | null; payeeName: string | null; subtotal: string; taxAmount: string; withholdingAmount: string; amountPaid: string; rejectionReason: string | null; reference: string | null; firstApprovedBy: string | null; firstApprovedAt: string | null; selfApproved: boolean; payments: { paymentNo: string; paymentDate: string; amount: string; cashAccountName: string }[] }
interface Category { id: string; name: string; accountId: string; accountCode: string; accountName: string; active: boolean }
const session = useSession();
const confirm = useConfirm();
const tab = ref('expenses');
const cats = useApiQuery(['finance', 'expense-categories'], () => api.get<{ data: Category[] }>('/finance/expense-categories').then((r) => r.data));
const suppliers = useSuppliers();
const cash = useCashAccounts();
const accounts = useAccounts();
const tax = useTax();

const search = ref('');
const status = ref('all');
const categoryId = ref<string | null>(null);
const from = ref<string | null>(null);
const to = ref<string | null>(null);
const page = ref(1);
watch([search, status, categoryId, from, to], () => (page.value = 1));
const query = computed(() => ({ page: page.value, pageSize: 25, search: search.value, status: status.value, categoryId: categoryId.value, from: from.value, to: to.value }));
const list = useApiQuery(computed(() => ['finance', 'expenses', query.value]), () => api.get<Paged<ExpenseRow>>('/finance/expenses', query.value), { keepPrevious: true, enabled: () => tab.value === 'expenses' });

// Create
const formOpen = ref(false);
const blank = () => ({ categoryId: null as string | null, supplierId: null as string | null, payeeName: '', expenseDate: today(session.timezone), dueDate: null as string | null, description: '', reference: '', amount: '', amountIncludesTax: false, taxCodeId: null as string | null, withholdingRuleId: null as string | null, payNow: false, cashAccountId: null as string | null });
const form = reactive(blank());
const defaultCashAccount = () => cash.data.value?.find((a) => a.accountKind === 'cash' && a.active)?.id ?? cash.data.value?.find((a) => a.active)?.id ?? null;
const openForm = () => { Object.assign(form, blank(), { cashAccountId: defaultCashAccount() }); formOpen.value = true; };
// The cash accounts may load after the form opens: fill the default as soon as they arrive.
watch([() => cash.data.value, () => form.payNow], () => { if (form.payNow && !form.cashAccountId) form.cashAccountId = defaultCashAccount(); });
const canPayNow = computed(() => session.can('expenses.approve') && session.can('expenses.pay'));
const create = useApiMutation(() => api.post('/finance/expenses', { ...form, payeeName: form.payeeName || null, reference: form.reference || null, submit: true, payNow: form.payNow ? { cashAccountId: form.cashAccountId!, paymentDate: form.expenseDate } : undefined }), {
  success: (r) => ((r as { data?: { paymentStatus?: string } }).data?.paymentStatus === 'paid' ? 'Expense recorded and paid' : 'Expense submitted for approval'), invalidate: [['finance']], onSuccess: () => (formOpen.value = false),
});
const errors = computed(() => fieldErrors(create.error.value));

// Detail
const selectedId = ref<string | null>(null);
const detail = useApiQuery(computed(() => ['finance', 'expense', selectedId.value]), () => api.get<{ data: Expense }>(`/finance/expenses/${selectedId.value}`).then((r) => r.data), { enabled: () => !!selectedId.value });
const decide = useApiMutation(({ decision, reason }: { decision: 'approve' | 'reject'; reason?: string }) => api.post<{ data: Expense }>(`/finance/expenses/${selectedId.value}/decision`, { decision, reason }), {
  success: (r) => (r.data.status === 'pending_approval' && r.data.firstApprovedBy ? 'First approval recorded — a second approver must approve it' : r.data.status === 'approved' ? 'Expense approved' : 'Expense updated'),
  invalidate: [['finance']],
});
/** Second-approval state (Phase 8): the first approver cannot give the second approval. */
const awaitingSecond = computed(() => detail.data.value?.status === 'pending_approval' && !!detail.data.value.firstApprovedBy);
const iGaveFirst = computed(() => awaitingSecond.value && detail.data.value?.firstApprovedBy === session.user?.id);
async function reject() {
  const r = await confirm({ title: 'Reject this expense?', confirmLabel: 'Reject', tone: 'danger', requireReason: true });
  if (r.confirmed) decide.mutate({ decision: 'reject', reason: r.reason });
}
const voidIt = useApiMutation((reason: string) => api.post(`/finance/expenses/${selectedId.value}/void`, { reason }), { success: 'Expense voided', invalidate: [['finance']] });
async function onVoid() {
  const r = await confirm({ title: 'Void this expense?', message: 'Its accounting entry is reversed. Paid expenses cannot be voided.', confirmLabel: 'Void', tone: 'danger', requireReason: true });
  if (r.confirmed) voidIt.mutate(r.reason);
}
const payOpen = ref(false);
const pay = reactive({ cashAccountId: null as string | null, amount: '', paymentDate: today(session.timezone), reference: '' });
const doPay = useApiMutation(() => api.post(`/finance/expenses/${selectedId.value}/payments`, { ...pay, reference: pay.reference || null }), { success: 'Payment recorded', invalidate: [['finance']], onSuccess: () => (payOpen.value = false) });
function openPay() {
  Object.assign(pay, { cashAccountId: cash.data.value?.find((a) => a.accountKind === 'cash')?.id ?? null, amount: String(Number(detail.data.value?.balanceDue ?? 0)), paymentDate: today(session.timezone), reference: '' });
  payOpen.value = true;
}

// Recurring
interface Recurring { id: string; name: string; categoryId: string; amount: string; currency: string; frequency: string; nextRunDate: string; active: boolean; endDate: string | null }
const recurring = useApiQuery(['finance', 'recurring'], () => api.get<{ data: Recurring[] }>('/finance/recurring-expenses').then((r) => r.data), { enabled: () => tab.value === 'recurring' });
const recOpen = ref(false);
const recEditing = ref<Recurring | null>(null);
const rec = reactive({ name: '', categoryId: null as string | null, supplierId: null as string | null, amount: '', frequency: 'monthly', startDate: today(session.timezone), endDate: null as string | null, dueDays: '0', active: true });
function editRec(r?: Recurring) {
  recEditing.value = r ?? null;
  Object.assign(rec, r ? { ...r, amount: String(Number(r.amount)), startDate: r.nextRunDate, dueDays: '0' } : { name: '', categoryId: null, supplierId: null, amount: '', frequency: 'monthly', startDate: today(session.timezone), endDate: null, dueDays: '0', active: true });
  recOpen.value = true;
}
const saveRec = useApiMutation(() => (recEditing.value ? api.put(`/finance/recurring-expenses/${recEditing.value.id}`, { ...rec, dueDays: Number(rec.dueDays) }) : api.post('/finance/recurring-expenses', { ...rec, dueDays: Number(rec.dueDays) })), { success: 'Recurring expense saved', invalidate: [['finance']], onSuccess: () => (recOpen.value = false) });
const generate = useApiMutation(() => api.post<{ data: { created: number } }>('/finance/recurring-expenses/generate'), { success: (r) => `${r.data.created} expense(s) created for approval`, invalidate: [['finance']] });

// Categories
const catOpen = ref(false);
const catEditing = ref<Category | null>(null);
const cat = reactive({ name: '', accountId: null as string | null, active: true });
const editCat = (c?: Category) => { catEditing.value = c ?? null; Object.assign(cat, c ? { name: c.name, accountId: c.accountId, active: c.active } : { name: '', accountId: null, active: true }); catOpen.value = true; };
const saveCat = useApiMutation(() => (catEditing.value ? api.patch(`/finance/expense-categories/${catEditing.value.id}`, cat) : api.post('/finance/expense-categories', cat)), { success: 'Category saved', invalidate: [['finance']], onSuccess: () => (catOpen.value = false) });
const catName = (id: string) => cats.data.value?.find((c) => c.id === id)?.name ?? '—';
</script>
<template>
  <div class="page">
    <UiPageHeader title="Expenses" description="Approval books the expense against payables; payment settles it — two separate accounting events.">
      <template #actions>
        <UiPermissionGate permission="expenses.manage"><UiButton v-if="tab === 'recurring'" :icon="Repeat" :loading="generate.isPending.value" @click="generate.mutate(undefined)">Generate due</UiButton></UiPermissionGate>
        <UiPermissionGate permission="expenses.manage"><UiButton variant="primary" :icon="Plus" @click="tab === 'recurring' ? editRec() : tab === 'categories' ? editCat() : openForm()">{{ tab === 'recurring' ? 'New recurring' : tab === 'categories' ? 'New category' : 'Record expense' }}</UiButton></UiPermissionGate>
      </template>
    </UiPageHeader>
    <UiTabs v-model="tab" :tabs="[{ key: 'expenses', label: 'Expenses' }, { key: 'recurring', label: 'Recurring' }, { key: 'categories', label: 'Categories' }]" class="mb" />

    <UiCard v-if="tab === 'expenses'" flush :padded="false">
      <UiFilterPanel :active-count="[status !== 'all', categoryId, from, to].filter(Boolean).length" @clear="status = 'all'; categoryId = from = to = null">
        <template #search><UiSearchInput v-model="search" placeholder="Number, description or payee" /></template>
        <UiSelect v-model="status" :options="[{ value: 'all', label: 'All statuses' }, { value: 'pending_approval', label: 'Awaiting approval' }, { value: 'approved', label: 'Approved' }, { value: 'rejected', label: 'Rejected' }, { value: 'void', label: 'Void' }]" aria-label="Status" />
        <UiSelect v-model="categoryId" :options="(cats.data.value ?? []).map((c) => ({ value: c.id, label: c.name }))" placeholder="All categories" aria-label="Category" />
        <UiDatePicker v-model="from" aria-label="From" /><UiDatePicker v-model="to" aria-label="To" />
      </UiFilterPanel>
      <UiDataTable :columns="[{ key: 'expenseNo', label: 'Expense' }, { key: 'categoryName', label: 'Category', hideBelow: 'md' }, { key: 'expenseDate', label: 'Date', hideBelow: 'sm' }, { key: 'status', label: 'Status' }, { key: 'total', label: 'Amount', align: 'right' }]" :rows="list.data.value?.data" :loading="list.isFetching.value" clickable @row-click="(e) => (selectedId = e.id)">
        <template #cell-expenseNo="{ row }"><span class="cell-title">{{ row.description }}</span><div class="cell-sub"><span class="mono">{{ row.expenseNo }}</span>{{ row.payee ? ` · ${row.payee}` : '' }}</div></template>
        <template #cell-expenseDate="{ row }">{{ formatDate(row.expenseDate) }}</template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /> <UiStatusBadge v-if="row.status === 'approved'" :status="row.paymentStatus" /></template>
        <template #cell-total="{ row }">{{ formatMoney(row.total, row.currency) }}</template>
        <template #empty><UiEmptyState :icon="Wallet" title="No expenses recorded" description="Record rent, utilities and other costs to track spending and payables." /></template>
      </UiDataTable>
      <UiPagination v-if="list.data.value?.meta.total" v-model:page="page" :page-size="25" :total="list.data.value.meta.total" />
    </UiCard>

    <UiCard v-else-if="tab === 'recurring'" flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Name' }, { key: 'frequency', label: 'Frequency' }, { key: 'nextRunDate', label: 'Next' }, { key: 'amount', label: 'Amount', align: 'right' }]" :rows="recurring.data.value" :loading="recurring.isLoading.value" clickable empty-title="No recurring expenses" empty-description="Templates create expenses automatically for approval." @row-click="editRec">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span> <UiStatusBadge v-if="!row.active" status="inactive" /><div class="cell-sub">{{ catName(row.categoryId) }}</div></template>
        <template #cell-frequency="{ row }"><span class="muted" style="text-transform: capitalize">{{ row.frequency }}</span></template>
        <template #cell-nextRunDate="{ row }">{{ formatDate(row.nextRunDate) }}</template>
        <template #cell-amount="{ row }">{{ formatMoney(row.amount, row.currency) }}</template>
      </UiDataTable>
    </UiCard>

    <UiCard v-else flush :padded="false">
      <UiDataTable :columns="[{ key: 'name', label: 'Category' }, { key: 'account', label: 'Posts to' }]" :rows="cats.data.value" :loading="cats.isLoading.value" clickable @row-click="editCat">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span> <UiStatusBadge v-if="!row.active" status="inactive" /></template>
        <template #cell-account="{ row }"><span class="mono subtle">{{ row.accountCode }}</span> {{ row.accountName }}</template>
      </UiDataTable>
    </UiCard>

    <UiDrawer v-model:open="formOpen" title="Record expense" width="560px">
      <form id="exp-form" class="ui-stack" @submit.prevent="create.mutate(undefined)">
        <UiFormField label="Description" required :error="errors.description"><template #default="{ id }"><UiTextInput :id="id" v-model="form.description" autofocus /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Category" required><template #default="{ id }"><UiSelect :id="id" v-model="form.categoryId" :options="(cats.data.value ?? []).filter((c) => c.active).map((c) => ({ value: c.id, label: c.name }))" placeholder="Choose" /></template></UiFormField>
          <UiFormField label="Date"><template #default="{ id }"><UiDatePicker :id="id" v-model="form.expenseDate" /></template></UiFormField>
          <UiFormField label="Supplier"><template #default="{ id }"><UiSelect :id="id" v-model="form.supplierId" :options="suppliers.options.value" placeholder="None" /></template></UiFormField>
          <UiFormField v-if="!form.supplierId" label="Payee"><template #default="{ id }"><UiTextInput :id="id" v-model="form.payeeName" /></template></UiFormField>
          <UiFormField label="Amount" required :error="errors.amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.amount" :currency="session.currency" /></template></UiFormField>
          <UiFormField label="Reference"><template #default="{ id }"><UiTextInput :id="id" v-model="form.reference" placeholder="Invoice / receipt no." /></template></UiFormField>
          <UiFormField label="VAT"><template #default="{ id }"><UiSelect :id="id" v-model="form.taxCodeId" :options="(tax.data.value?.codes ?? []).filter((c) => c.active && c.appliesTo !== 'sales').map((c) => ({ value: c.id, label: `${c.code} (${Number(c.currentRate ?? 0)}%)` }))" placeholder="None" /></template></UiFormField>
          <UiFormField label="Withholding tax"><template #default="{ id }"><UiSelect :id="id" v-model="form.withholdingRuleId" :options="(tax.data.value?.withholding ?? []).filter((w) => w.active).map((w) => ({ value: w.id, label: `${w.name} (${Number(w.rate)}%)` }))" placeholder="None" /></template></UiFormField>
        </div>
        <UiCheckbox v-if="form.taxCodeId" v-model="form.amountIncludesTax" label="Amount includes VAT" />
        <template v-if="canPayNow">
          <UiSwitch v-model="form.payNow" label="Already paid" description="Approves and records the payment now (two journal entries)." />
          <UiFormField v-if="form.payNow" label="Paid from"><template #default="{ id }"><UiSelect :id="id" v-model="form.cashAccountId" :options="cash.options.value" /></template></UiFormField>
        </template>
        <UiAlert v-else tone="info">The expense will be sent for approval.</UiAlert>
      </form>
      <template #footer><UiButton @click="formOpen = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="exp-form" :disabled="!form.categoryId || !form.amount || !form.description || (form.payNow && !form.cashAccountId)" :loading="create.isPending.value">{{ form.payNow ? 'Record & pay' : 'Submit' }}</UiButton></template>
    </UiDrawer>

    <UiDrawer :open="!!selectedId" :title="detail.data.value?.description ?? 'Expense'" :description="detail.data.value?.expenseNo" width="520px" @update:open="(v) => !v && (selectedId = null)">
      <template v-if="detail.data.value">
        <div class="ui-stack">
          <div class="toolbar">
            <UiStatusBadge :status="detail.data.value.status" :label="awaitingSecond ? 'approved 1 of 2' : undefined" /><UiStatusBadge v-if="detail.data.value.status === 'approved'" :status="detail.data.value.paymentStatus" />
            <UiStatusBadge v-if="detail.data.value.selfApproved" tone="info" label="self-approved" :dot="false" title="Approved by the person who entered it; recorded in the audit log" />
          </div>
          <UiAlert v-if="awaitingSecond" tone="info">First approval given {{ iGaveFirst ? 'by you' : 'by another approver' }} on {{ formatDate(detail.data.value.firstApprovedAt) }}. This amount needs a second, different approver{{ iGaveFirst ? '' : ' — you can give it' }}.</UiAlert>
          <UiAlert v-if="detail.data.value.rejectionReason" tone="danger">{{ detail.data.value.rejectionReason }}</UiAlert>
          <dl class="kv">
            <dt>Category</dt><dd>{{ detail.data.value.categoryName }}</dd>
            <dt>Date</dt><dd>{{ formatDate(detail.data.value.expenseDate) }}</dd>
            <dt>Payee</dt><dd>{{ detail.data.value.payee ?? detail.data.value.payeeName ?? '—' }}</dd>
            <dt>Net</dt><dd class="tabular">{{ formatMoney(detail.data.value.subtotal, detail.data.value.currency) }}</dd>
            <dt>VAT</dt><dd class="tabular">{{ formatMoney(detail.data.value.taxAmount, detail.data.value.currency) }}</dd>
            <template v-if="Number(detail.data.value.withholdingAmount)"><dt>Withholding</dt><dd class="tabular">−{{ formatMoney(detail.data.value.withholdingAmount, detail.data.value.currency) }}</dd></template>
            <dt>Total</dt><dd class="tabular"><strong>{{ formatMoney(detail.data.value.total, detail.data.value.currency) }}</strong></dd>
            <dt>Balance due</dt><dd class="tabular">{{ formatMoney(detail.data.value.balanceDue, detail.data.value.currency) }}</dd>
          </dl>
          <AttachmentList entity-type="expense" :entity-id="detail.data.value.id" :can-upload="session.can('expenses.manage') && detail.data.value.status !== 'void'" :can-remove="session.can('expenses.manage') && ['draft', 'pending_approval', 'rejected'].includes(detail.data.value.status)" />
          <ul v-if="detail.data.value.payments.length" class="pays"><li v-for="p in detail.data.value.payments" :key="p.paymentNo">{{ p.paymentNo }} · {{ formatMoney(p.amount, detail.data.value.currency) }} from {{ p.cashAccountName }} <span class="muted">{{ formatDate(p.paymentDate) }}</span></li></ul>
        </div>
      </template>
      <template #footer>
        <template v-if="detail.data.value">
          <UiPermissionGate permission="expenses.approve">
            <template v-if="detail.data.value.status === 'pending_approval' || detail.data.value.status === 'draft'"><UiButton :icon="X" @click="reject">Reject</UiButton><UiButton variant="primary" :icon="Check" :disabled="iGaveFirst" :title="iGaveFirst ? 'Someone else must give the second approval' : undefined" :loading="decide.isPending.value" @click="decide.mutate({ decision: 'approve' })">{{ awaitingSecond ? 'Give second approval' : 'Approve' }}</UiButton></template>
            <UiButton v-if="['approved', 'pending_approval', 'draft'].includes(detail.data.value.status) && Number(detail.data.value.amountPaid) === 0" :icon="Ban" @click="onVoid">Void</UiButton>
          </UiPermissionGate>
          <UiPermissionGate permission="expenses.pay"><UiButton v-if="detail.data.value.status === 'approved' && Number(detail.data.value.balanceDue) > 0" variant="primary" :icon="Wallet" @click="openPay">Pay</UiButton></UiPermissionGate>
        </template>
      </template>
    </UiDrawer>
    <UiModal v-model:open="payOpen" title="Pay expense" size="sm">
      <div class="ui-stack">
        <UiFormField label="Pay from"><template #default="{ id }"><UiSelect :id="id" v-model="pay.cashAccountId" :options="cash.options.value" /></template></UiFormField>
        <div class="form-grid"><UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="pay.amount" :currency="session.currency" /></template></UiFormField><UiFormField label="Date"><template #default="{ id }"><UiDatePicker :id="id" v-model="pay.paymentDate" /></template></UiFormField></div>
        <UiFormField label="Reference"><template #default="{ id }"><UiTextInput :id="id" v-model="pay.reference" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="payOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!pay.cashAccountId" :loading="doPay.isPending.value" @click="doPay.mutate(undefined)">Record payment</UiButton></template>
    </UiModal>
    <UiModal v-model:open="recOpen" :title="recEditing ? 'Edit recurring expense' : 'New recurring expense'" size="md">
      <div class="ui-stack">
        <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="rec.name" placeholder="Shop rent" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Category"><template #default="{ id }"><UiSelect :id="id" v-model="rec.categoryId" :options="(cats.data.value ?? []).map((c) => ({ value: c.id, label: c.name }))" placeholder="Choose" /></template></UiFormField>
          <UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="rec.amount" :currency="session.currency" /></template></UiFormField>
          <UiFormField label="Frequency"><template #default="{ id }"><UiSelect :id="id" v-model="rec.frequency" :options="['weekly', 'monthly', 'quarterly', 'yearly'].map((f) => ({ value: f, label: f[0]!.toUpperCase() + f.slice(1) }))" /></template></UiFormField>
          <UiFormField :label="recEditing ? 'Next date' : 'First date'"><template #default="{ id }"><UiDatePicker :id="id" v-model="rec.startDate" /></template></UiFormField>
          <UiFormField label="Supplier"><template #default="{ id }"><UiSelect :id="id" v-model="rec.supplierId" :options="suppliers.options.value" placeholder="None" /></template></UiFormField>
          <UiFormField label="End date" hint="Optional"><template #default="{ id }"><UiDatePicker :id="id" v-model="rec.endDate" /></template></UiFormField>
        </div>
        <UiSwitch v-model="rec.active" label="Active" />
      </div>
      <template #footer><UiButton @click="recOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!rec.name || !rec.categoryId || !rec.amount" :loading="saveRec.isPending.value" @click="saveRec.mutate(undefined)">Save</UiButton></template>
    </UiModal>
    <UiModal v-model:open="catOpen" :title="catEditing ? 'Edit category' : 'New expense category'" size="sm">
      <div class="ui-stack">
        <UiFormField label="Name"><template #default="{ id }"><UiTextInput :id="id" v-model="cat.name" /></template></UiFormField>
        <UiFormField label="Expense account"><template #default="{ id }"><UiSelect :id="id" v-model="cat.accountId" :options="accounts.options(['expense', 'cogs', 'other_expense'])" placeholder="Choose" /></template></UiFormField>
        <UiSwitch v-if="catEditing" v-model="cat.active" label="Active" />
      </div>
      <template #footer><UiButton @click="catOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!cat.name || !cat.accountId" :loading="saveCat.isPending.value" @click="saveCat.mutate(undefined)">Save</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.pays { list-style: none; margin: 0; padding: 0; font-size: var(--text-sm); display: flex; flex-direction: column; gap: 6px; }
</style>
