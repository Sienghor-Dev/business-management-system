<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ArrowLeftRight, Banknote, CheckCheck, Landmark, Plus, Scale } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiDatePicker, UiDrawer, UiDropdown, UiEmptyState, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiTextInput, formatDate, formatMoney } from '@bms/ui';
import { api } from '@/app/api';
import { today, useAccounts, useCashAccounts, type CashAccount } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

const session = useSession();
const cash = useCashAccounts();
const accounts = useAccounts();
const selected = ref<CashAccount | null>(null);
const active = computed(() => selected.value ?? cash.data.value?.[0] ?? null);
const txns = useApiQuery(computed(() => ['finance', 'cash-txns', active.value?.id]), () => api.get<{ data: { id: string; date: string; entryNo: string; description: string; in: string; out: string; inForeign: string; outForeign: string; currency: string; reconciled: boolean }[] }>(`/finance/cash-accounts/${active.value!.id}/transactions`).then((r) => r.data), { enabled: () => !!active.value });

const accOpen = ref(false);
const acc = reactive({ name: '', accountKind: 'bank' as 'cash' | 'bank' | 'e_wallet', currency: session.currency, bankName: '', accountNumber: '' });
const saveAcc = useApiMutation(() => api.post('/finance/cash-accounts', { ...acc, bankName: acc.bankName || null, accountNumber: acc.accountNumber || null }), { success: 'Account created', invalidate: [['finance']], onSuccess: () => (accOpen.value = false) });

const txOpen = ref(false);
type TxType = 'receipt' | 'payment' | 'transfer' | 'deposit' | 'withdrawal';
/** Transfers between accounts; deposits/withdrawals fix the direction (cash → bank, bank → cash). */
const isMove = (t: TxType) => t === 'transfer' || t === 'deposit' || t === 'withdrawal';
const kind = (k: string) => (k === 'cash' ? 'cash' : 'bank');
const TX_TITLES: Record<TxType, string> = { receipt: 'Receive money', payment: 'Pay out money', transfer: 'Transfer between accounts', deposit: 'Deposit cash to bank', withdrawal: 'Withdraw cash from bank' };
const tx = reactive({ transactionType: 'receipt' as TxType, cashAccountId: null as string | null, counterCashAccountId: null as string | null, counterAccountId: null as string | null, transactionDate: today(session.timezone), amount: '', counterAmount: '', exchangeRate: '', reference: '', description: '' });
function openTx(type: TxType) {
  const accts = cash.data.value ?? [];
  const firstOf = (k: 'cash' | 'bank') => accts.find((a) => a.active && kind(a.accountKind) === k)?.id ?? null;
  const from = type === 'deposit' ? (active.value && kind(active.value.accountKind) === 'cash' ? active.value.id : firstOf('cash')) : type === 'withdrawal' ? (active.value && kind(active.value.accountKind) === 'bank' ? active.value.id : firstOf('bank')) : (active.value?.id ?? null);
  const to = type === 'deposit' ? firstOf('bank') : type === 'withdrawal' ? firstOf('cash') : null;
  Object.assign(tx, { transactionType: type, cashAccountId: from, counterCashAccountId: to, counterAccountId: null, transactionDate: today(session.timezone), amount: '', counterAmount: '', exchangeRate: '', reference: '', description: type === 'transfer' ? 'Transfer' : type === 'deposit' ? 'Cash deposit' : type === 'withdrawal' ? 'Cash withdrawal' : '' });
  txOpen.value = true;
}
const src = computed(() => cash.data.value?.find((a) => a.id === tx.cashAccountId));
const dest = computed(() => cash.data.value?.find((a) => a.id === tx.counterCashAccountId));
const optionsOfKind = (k?: 'cash' | 'bank') => (cash.data.value ?? []).filter((a) => a.active && (!k || kind(a.accountKind) === k)).map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` }));
const fromOptions = computed(() => (tx.transactionType === 'deposit' ? optionsOfKind('cash') : tx.transactionType === 'withdrawal' ? optionsOfKind('bank') : cash.options.value));
const toOptions = computed(() => (tx.transactionType === 'deposit' ? optionsOfKind('bank') : tx.transactionType === 'withdrawal' ? optionsOfKind('cash') : cash.options.value).filter((o) => o.value !== tx.cashAccountId));
const saveTx = useApiMutation(() => api.post('/finance/cash-transactions', { ...tx, counterAmount: tx.counterAmount || undefined, exchangeRate: tx.exchangeRate || undefined, reference: tx.reference || null, counterCashAccountId: tx.counterCashAccountId ?? undefined, counterAccountId: tx.counterAccountId ?? undefined }), { success: 'Transaction recorded', invalidate: [['finance']], onSuccess: () => (txOpen.value = false) });

// Reconciliation
interface Rec { id: string; statementDate: string; statementBalance: string; status: string; clearedBalance: string; difference: string; lines: { id: string; date: string; entryNo: string; description: string; amount: string; reconciliationId: string | null }[] }
const recId = ref<string | null>(null);
const recStart = reactive({ statementDate: today(session.timezone), statementBalance: '' });
const recStartOpen = ref(false);
const rec = useApiQuery(computed(() => ['finance', 'rec', recId.value]), () => api.get<{ data: Rec }>(`/finance/reconciliations/${recId.value}`).then((r) => r.data), { enabled: () => !!recId.value });
const startRec = useApiMutation(() => api.post<{ data: { id: string } }>('/finance/reconciliations', { cashAccountId: active.value!.id, ...recStart }), { onSuccess: (r) => { recId.value = r.data.id; recStartOpen.value = false; } });
const mark = useApiMutation(({ ids, cleared }: { ids: string[]; cleared: boolean }) => api.put(`/finance/reconciliations/${recId.value}/lines`, { journalLineIds: ids, cleared }), { invalidate: [['finance', 'rec']] });
const complete = useApiMutation(() => api.post(`/finance/reconciliations/${recId.value}/complete`), { success: 'Reconciliation completed', invalidate: [['finance']], onSuccess: () => (recId.value = null) });
const kindIcon = { cash: Banknote, bank: Landmark, e_wallet: Landmark };
</script>
<template>
  <div class="page">
    <UiPageHeader title="Cash & bank" description="Balances come from the ledger. Record money moving in, out and between accounts.">
      <template #actions>
        <UiPermissionGate permission="cash.manage">
          <UiButton :icon="Plus" @click="accOpen = true">New account</UiButton>
          <UiDropdown :items="[{ label: 'Transfer between accounts', onSelect: () => openTx('transfer') }, { label: 'Deposit cash to bank', onSelect: () => openTx('deposit') }, { label: 'Withdraw cash from bank', onSelect: () => openTx('withdrawal') }]">
            <template #trigger="{ toggle, open }"><UiButton :icon="ArrowLeftRight" aria-haspopup="menu" :aria-expanded="open" @click="toggle">Move money</UiButton></template>
          </UiDropdown>
          <UiButton @click="openTx('payment')">Pay out</UiButton>
          <UiButton variant="primary" @click="openTx('receipt')">Receive</UiButton>
        </UiPermissionGate>
      </template>
    </UiPageHeader>
    <section class="accounts">
      <button v-for="a in cash.data.value" :key="a.id" type="button" class="ui-card acct" :class="{ active: active?.id === a.id }" @click="selected = a">
        <span class="acct__icon"><component :is="kindIcon[a.accountKind]" /></span>
        <span class="acct__name">{{ a.name }}<span class="cell-sub">{{ a.bankName ?? a.accountKind }} · {{ a.ledgerCode }}</span></span>
        <strong class="acct__bal tabular">{{ formatMoney(a.currency === session.currency ? a.balanceBase : a.balance, a.currency) }}</strong>
        <span v-if="a.currency !== session.currency" class="cell-sub">≈ {{ formatMoney(a.balanceBase, session.currency) }}</span>
        <span v-if="a.accountKind === 'bank'" class="cell-sub">{{ a.reconciledTo ? `Reconciled to ${formatDate(a.reconciledTo)}` : 'Never reconciled' }}</span>
      </button>
    </section>
    <UiCard v-if="active" :title="active.name" description="Last 90 days" flush>
      <template #actions><UiPermissionGate permission="cash.reconcile"><UiButton v-if="active.accountKind === 'bank'" size="sm" :icon="Scale" @click="recStart.statementBalance = ''; recStartOpen = true">Reconcile</UiButton></UiPermissionGate></template>
      <UiDataTable :columns="[{ key: 'date', label: 'Date' }, { key: 'description', label: 'Description' }, { key: 'in', label: 'In', align: 'right' }, { key: 'out', label: 'Out', align: 'right' }]" :rows="txns.data.value" :loading="txns.isFetching.value" dense>
        <template #cell-date="{ row }">{{ formatDate(row.date) }}</template>
        <template #cell-description="{ row }">{{ row.description }} <UiStatusBadge v-if="row.reconciled" status="ok" label="Cleared" :dot="false" /><div class="cell-sub mono">{{ row.entryNo }}</div></template>
        <template #cell-in="{ row }"><span class="num-pos">{{ Number(row.in) ? formatMoney(active.currency === session.currency ? row.in : row.inForeign, active.currency) : '' }}</span></template>
        <template #cell-out="{ row }"><span class="num-neg">{{ Number(row.out) ? formatMoney(active.currency === session.currency ? row.out : row.outForeign, active.currency) : '' }}</span></template>
        <template #empty><UiEmptyState title="No transactions in the last 90 days" compact /></template>
      </UiDataTable>
    </UiCard>

    <UiModal v-model:open="accOpen" title="New cash or bank account" description="A dedicated ledger account is created automatically." size="sm">
      <div class="ui-stack">
        <UiFormField label="Name"><template #default="{ id }"><UiTextInput :id="id" v-model="acc.name" placeholder="ABA USD account" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Type"><template #default="{ id }"><UiSelect :id="id" v-model="acc.accountKind" :options="[{ value: 'bank', label: 'Bank' }, { value: 'cash', label: 'Cash' }, { value: 'e_wallet', label: 'E-wallet' }]" /></template></UiFormField>
          <UiFormField label="Currency"><template #default="{ id }"><UiSelect :id="id" v-model="acc.currency" :options="['KHR', 'USD'].map((c) => ({ value: c, label: c }))" /></template></UiFormField>
        </div>
        <template v-if="acc.accountKind !== 'cash'"><UiFormField label="Bank"><template #default="{ id }"><UiTextInput :id="id" v-model="acc.bankName" /></template></UiFormField><UiFormField label="Account number"><template #default="{ id }"><UiTextInput :id="id" v-model="acc.accountNumber" /></template></UiFormField></template>
      </div>
      <template #footer><UiButton @click="accOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!acc.name" :loading="saveAcc.isPending.value" @click="saveAcc.mutate(undefined)">Create</UiButton></template>
    </UiModal>

    <UiModal v-model:open="txOpen" :title="TX_TITLES[tx.transactionType]" size="md">
      <div class="ui-stack">
        <div class="form-grid">
          <UiFormField :label="tx.transactionType === 'receipt' ? 'Into' : 'From'"><template #default="{ id }"><UiSelect :id="id" v-model="tx.cashAccountId" :options="fromOptions" /></template></UiFormField>
          <UiFormField v-if="isMove(tx.transactionType)" label="To"><template #default="{ id }"><UiSelect :id="id" v-model="tx.counterCashAccountId" :options="toOptions" placeholder="Choose" /></template></UiFormField>
          <UiFormField v-else :label="tx.transactionType === 'receipt' ? 'Source (credit account)' : 'Purpose (debit account)'"><template #default="{ id }"><UiSelect :id="id" v-model="tx.counterAccountId" :options="accounts.options()" placeholder="Choose account" /></template></UiFormField>
          <UiFormField label="Amount"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="tx.amount" :currency="src?.currency ?? session.currency" /></template></UiFormField>
          <UiFormField label="Date"><template #default="{ id }"><UiDatePicker :id="id" v-model="tx.transactionDate" /></template></UiFormField>
          <UiFormField v-if="isMove(tx.transactionType) && dest && src && dest.currency !== src.currency" :label="`Received in ${dest.currency}`"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="tx.counterAmount" :currency="dest.currency" /></template></UiFormField>
          <UiFormField v-if="src && src.currency !== session.currency" :label="`Rate (1 ${src.currency})`" hint="Blank = latest stored rate"><template #default="{ id }"><UiNumberInput :id="id" v-model="tx.exchangeRate" :decimals="6" /></template></UiFormField>
        </div>
        <UiFormField label="Description" required><template #default="{ id }"><UiTextInput :id="id" v-model="tx.description" /></template></UiFormField>
        <UiFormField label="Reference"><template #default="{ id }"><UiTextInput :id="id" v-model="tx.reference" /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="txOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!tx.cashAccountId || !tx.amount || !tx.description" :loading="saveTx.isPending.value" @click="saveTx.mutate(undefined)">Record</UiButton></template>
    </UiModal>

    <UiModal v-model:open="recStartOpen" title="Start bank reconciliation" size="sm">
      <div class="ui-stack">
        <UiFormField label="Statement date"><template #default="{ id }"><UiDatePicker :id="id" v-model="recStart.statementDate" /></template></UiFormField>
        <UiFormField label="Statement closing balance"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="recStart.statementBalance" :currency="active?.currency" allow-negative /></template></UiFormField>
      </div>
      <template #footer><UiButton @click="recStartOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!recStart.statementBalance" :loading="startRec.isPending.value" @click="startRec.mutate(undefined)">Start</UiButton></template>
    </UiModal>
    <UiDrawer :open="!!recId" title="Reconcile" :description="rec.data.value ? `${active?.name} · statement ${formatDate(rec.data.value.statementDate)}` : ''" width="680px" @update:open="(v) => !v && (recId = null)">
      <template v-if="rec.data.value">
        <div class="recsum">
          <div><span class="muted">Statement</span><strong>{{ formatMoney(rec.data.value.statementBalance, active?.currency) }}</strong></div>
          <div><span class="muted">Cleared</span><strong>{{ formatMoney(rec.data.value.clearedBalance, active?.currency) }}</strong></div>
          <div :class="Number(rec.data.value.difference) === 0 ? 'num-pos' : 'num-neg'"><span class="muted">Difference</span><strong>{{ formatMoney(rec.data.value.difference, active?.currency) }}</strong></div>
        </div>
        <UiAlert v-if="Number(rec.data.value.difference) !== 0" tone="info" class="mb">Tick transactions that appear on the bank statement. Record missing bank fees or interest first.</UiAlert>
        <ul class="reclines">
          <li v-for="l in rec.data.value.lines" :key="l.id">
            <label><input type="checkbox" :checked="!!l.reconciliationId" @change="mark.mutate({ ids: [l.id], cleared: ($event.target as HTMLInputElement).checked })" /> {{ formatDate(l.date) }} · {{ l.description }}</label>
            <span class="tabular" :class="Number(l.amount) < 0 ? 'num-neg' : 'num-pos'">{{ formatMoney(l.amount, active?.currency) }}</span>
          </li>
        </ul>
      </template>
      <template #footer><UiButton @click="mark.mutate({ ids: rec.data.value?.lines.map((l) => l.id) ?? [], cleared: true })">Clear all</UiButton><UiButton variant="primary" :icon="CheckCheck" :disabled="Number(rec.data.value?.difference ?? 1) !== 0" :loading="complete.isPending.value" @click="complete.mutate(undefined)">Complete</UiButton></template>
    </UiDrawer>
  </div>
</template>
<style scoped>
.accounts { display: grid; grid-template-columns: repeat(auto-fill, minmax(240px, 1fr)); gap: var(--density-gap); margin-bottom: var(--space-6); }
.acct { display: flex; flex-direction: column; align-items: flex-start; gap: 4px; padding: var(--space-4) var(--space-5); text-align: left; cursor: pointer; transition: border-color var(--duration-fast), transform var(--duration-fast); }
.acct:hover { transform: translateY(-1px); }
.acct.active { border-color: var(--primary); box-shadow: 0 0 0 3px var(--focus-ring); }
.acct__icon { width: 34px; height: 34px; border-radius: var(--radius-md); display: grid; place-items: center; background: var(--primary-soft); color: var(--primary-text); margin-bottom: var(--space-2); }
.acct__icon svg { width: 18px; height: 18px; }
.acct__name { display: flex; flex-direction: column; font-weight: var(--weight-medium); }
.acct__bal { font-size: var(--text-xl); letter-spacing: -0.02em; margin-top: var(--space-2); }
.mb { margin-bottom: var(--space-4); }
.recsum { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: var(--space-3); margin-bottom: var(--space-4); }
.recsum div { display: flex; flex-direction: column; padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); }
.reclines { list-style: none; margin: 0; padding: 0; }
.reclines li { display: flex; justify-content: space-between; gap: var(--space-3); padding: 8px 0; border-bottom: 1px solid var(--border); font-size: var(--text-sm); }
.reclines label { display: flex; gap: var(--space-2); align-items: center; cursor: pointer; }
</style>
