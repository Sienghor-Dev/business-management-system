<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Ban, CheckCircle2, PackageCheck, Pencil, Undo2, Wallet } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiDatePicker, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiSkeleton, UiStatusBadge, UiTextInput, formatDate, formatMoney, formatQuantity, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { today, useCashAccounts } from '@/app/finance';
import AttachmentList from '@/components/AttachmentList.vue';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface Line { id: string; lineNo: number; productName: string; sku: string; quantity: string; receivedQuantity: string; returnedQuantity: string; unitCost: string; discountAmount: string; taxAmount: string; lineTotal: string; allocatedAdditionalCost: string; landedUnitCostBase: string }
interface Purchase { id: string; purchaseNo: string; supplierName: string; supplierInvoiceNo: string | null; purchaseDate: string; dueDate: string | null; status: string; receiptStatus: string; paymentStatus: string; currency: string; exchangeRate: string; subtotal: string; discountTotal: string; additionalCostTotal: string; taxTotal: string; total: string; amountPaid: string; returnedTotal: string; balanceDue: string; notes: string | null; locationName: string; journalEntryId: string | null; lines: Line[]; additionalCosts: { description: string; amount: string }[]; receipts: { receiptNo: string; receivedAt: string }[]; returns: { returnNo: string; returnDate: string; reason: string; total: string }[]; payments: { paymentNo: string; paymentDate: string; amount: string; cashAccountName: string }[] }
const route = useRoute();
const router = useRouter();
const session = useSession();
const confirm = useConfirm();
const id = computed(() => route.params.id as string);
const q = useApiQuery(computed(() => ['finance', 'purchase', id.value]), () => api.get<{ data: Purchase }>(`/finance/purchases/${id.value}`).then((r) => r.data));
const p = computed(() => q.data.value);
const cash = useCashAccounts();
const inv = [['finance'], ['products'], ['stock']];

const postOpen = ref(false);
const receiveAll = ref(true);
const partial = reactive<Record<string, string>>({});
const post = useApiMutation(() => api.post(`/finance/purchases/${id.value}/post`, receiveAll.value ? { receive: 'all' } : { receive: 'partial', lines: Object.entries(partial).filter(([, v]) => Number(v) > 0).map(([purchaseLineId, quantity]) => ({ purchaseLineId, quantity })) }), { success: 'Purchase posted', invalidate: inv, onSuccess: () => (postOpen.value = false) });

const receiveOpen = ref(false);
const receiving = reactive<Record<string, string>>({});
function openReceive() {
  for (const l of p.value?.lines ?? []) receiving[l.id] = String(Number(l.quantity) - Number(l.receivedQuantity));
  receiveOpen.value = true;
}
const receive = useApiMutation(() => api.post(`/finance/purchases/${id.value}/receive`, { lines: Object.entries(receiving).filter(([, v]) => Number(v) > 0).map(([purchaseLineId, quantity]) => ({ purchaseLineId, quantity })) }), { success: 'Goods received', invalidate: inv, onSuccess: () => (receiveOpen.value = false) });

const returnOpen = ref(false);
const ret = reactive({ returnDate: today(session.timezone), reason: '', qty: {} as Record<string, string> });
const doReturn = useApiMutation(() => api.post(`/finance/purchases/${id.value}/returns`, { returnDate: ret.returnDate, reason: ret.reason, lines: Object.entries(ret.qty).filter(([, v]) => Number(v) > 0).map(([purchaseLineId, quantity]) => ({ purchaseLineId, quantity })) }), { success: 'Return recorded', invalidate: inv, onSuccess: () => (returnOpen.value = false) });

const payOpen = ref(false);
const pay = reactive({ paymentDate: today(session.timezone), cashAccountId: null as string | null, amount: '', reference: '', exchangeRate: '' });
function openPay() {
  Object.assign(pay, { paymentDate: today(session.timezone), cashAccountId: cash.data.value?.find((a) => a.accountKind === 'bank')?.id ?? cash.data.value?.[0]?.id ?? null, amount: String(Number(p.value?.balanceDue ?? 0)), reference: '', exchangeRate: '' });
  payOpen.value = true;
}
const doPay = useApiMutation(() => api.post(`/finance/purchases/${id.value}/payments`, { ...pay, reference: pay.reference || null, exchangeRate: pay.exchangeRate || undefined }), { success: 'Payment recorded', invalidate: [['finance']], onSuccess: () => (payOpen.value = false) });
const cancel = useApiMutation(() => api.post(`/finance/purchases/${id.value}/cancel`), { success: 'Purchase cancelled', invalidate: [['finance']] });
async function onCancel() {
  if ((await confirm({ title: 'Cancel this draft?', confirmLabel: 'Cancel purchase', tone: 'danger' })).confirmed) cancel.mutate(undefined);
}
const money = (v: string | null | undefined) => formatMoney(v, p.value?.currency ?? session.currency);
</script>
<template>
  <div class="page">
    <template v-if="p">
      <UiPageHeader :title="p.purchaseNo" :description="`${p.supplierName}${p.supplierInvoiceNo ? ` · invoice ${p.supplierInvoiceNo}` : ''} · ${formatDate(p.purchaseDate)}`" :breadcrumbs="[{ label: 'Purchases', to: '/finance/purchases' }, { label: p.purchaseNo }]">
        <template #badge><UiStatusBadge :status="p.status" /><UiStatusBadge v-if="p.status === 'posted'" :status="p.paymentStatus" /></template>
        <template #actions>
          <UiPermissionGate permission="purchases.manage">
            <template v-if="p.status === 'draft'">
              <UiButton :icon="Ban" @click="onCancel">Cancel</UiButton>
              <UiButton :icon="Pencil" @click="router.push(`/finance/purchases/${p.id}/edit`)">Edit</UiButton>
              <UiButton variant="primary" :icon="CheckCircle2" @click="postOpen = true">Post</UiButton>
            </template>
            <template v-else-if="p.status === 'posted'">
              <UiButton v-if="p.receiptStatus !== 'received'" :icon="PackageCheck" @click="openReceive">Receive goods</UiButton>
              <UiButton :icon="Undo2" @click="ret.qty = {}; ret.reason = ''; returnOpen = true">Return</UiButton>
            </template>
          </UiPermissionGate>
          <UiPermissionGate permission="purchases.pay"><UiButton v-if="p.status === 'posted' && Number(p.balanceDue) > 0" variant="primary" :icon="Wallet" @click="openPay">Record payment</UiButton></UiPermissionGate>
        </template>
      </UiPageHeader>
      <UiAlert v-if="p.status === 'posted' && p.receiptStatus !== 'received'" tone="info" class="mb">Some goods have not arrived yet. Their cost sits in “Goods received not yet stocked” until you receive them.</UiAlert>
      <div class="split">
        <UiCard title="Items" flush>
          <UiDataTable :columns="[{ key: 'productName', label: 'Product' }, { key: 'quantity', label: 'Qty', align: 'right' }, { key: 'unitCost', label: 'Unit cost', align: 'right', hideBelow: 'sm' }, { key: 'landed', label: 'Landed cost', align: 'right', hideBelow: 'md' }, { key: 'lineTotal', label: 'Total', align: 'right' }]" :rows="p.lines" dense>
            <template #cell-productName="{ row }"><div class="cell-title">{{ row.productName }}</div><div class="cell-sub"><span class="mono">{{ row.sku }}</span> · received {{ formatQuantity(row.receivedQuantity) }}<template v-if="Number(row.returnedQuantity)"> · returned {{ formatQuantity(row.returnedQuantity) }}</template></div></template>
            <template #cell-quantity="{ row }">{{ formatQuantity(row.quantity) }}</template>
            <template #cell-unitCost="{ row }">{{ money(row.unitCost) }}</template>
            <template #cell-landed="{ row }"><span class="muted">{{ formatMoney(row.landedUnitCostBase, session.currency) }}</span></template>
            <template #cell-lineTotal="{ row }">{{ money(row.lineTotal) }}</template>
          </UiDataTable>
        </UiCard>
        <div class="ui-stack">
          <UiCard title="Summary">
            <dl class="kv">
              <dt>Subtotal</dt><dd class="tabular">{{ money(p.subtotal) }}</dd>
              <template v-if="Number(p.discountTotal)"><dt>Discounts</dt><dd class="tabular">−{{ money(p.discountTotal) }}</dd></template>
              <template v-if="Number(p.additionalCostTotal)"><dt>Additional costs</dt><dd class="tabular">{{ money(p.additionalCostTotal) }}</dd></template>
              <dt>VAT</dt><dd class="tabular">{{ money(p.taxTotal) }}</dd>
              <dt><strong>Total</strong></dt><dd class="tabular"><strong>{{ money(p.total) }}</strong></dd>
              <template v-if="p.currency !== session.currency"><dt>Rate</dt><dd>1 {{ p.currency }} = {{ Number(p.exchangeRate).toLocaleString() }} {{ session.currency }}</dd></template>
              <dt>Paid</dt><dd class="tabular">{{ money(p.amountPaid) }}</dd>
              <template v-if="Number(p.returnedTotal)"><dt>Returned</dt><dd class="tabular">{{ money(p.returnedTotal) }}</dd></template>
              <dt>Balance due</dt><dd class="tabular"><strong>{{ money(p.balanceDue) }}</strong></dd>
              <dt>Location</dt><dd>{{ p.locationName }}</dd>
              <template v-if="p.dueDate"><dt>Due</dt><dd>{{ formatDate(p.dueDate) }}</dd></template>
            </dl>
            <RouterLink v-if="p.journalEntryId && session.can('accounts.view')" :to="`/finance/journals`" class="journal-link">View journal entries →</RouterLink>
          </UiCard>
          <AttachmentList entity-type="purchase" :entity-id="p.id" :can-upload="session.can('purchases.manage') && p.status !== 'cancelled'" :can-remove="session.can('purchases.manage') && p.status === 'draft'" />
          <UiCard v-if="p.payments.length || p.returns.length || p.receipts.length" title="History" flush>
            <ul class="hist">
              <li v-for="r in p.receipts" :key="r.receiptNo"><PackageCheck /> {{ r.receiptNo }} received<span class="muted">{{ formatDate(r.receivedAt, session.timezone) }}</span></li>
              <li v-for="r in p.returns" :key="r.returnNo"><Undo2 /> {{ r.returnNo }} returned {{ money(r.total) }}<span class="muted">{{ formatDate(r.returnDate) }}</span></li>
              <li v-for="x in p.payments" :key="x.paymentNo"><Wallet /> {{ x.paymentNo }} paid {{ money(x.amount) }} from {{ x.cashAccountName }}<span class="muted">{{ formatDate(x.paymentDate) }}</span></li>
            </ul>
          </UiCard>
        </div>
      </div>

      <UiModal v-model:open="postOpen" title="Post purchase" description="Books the payable and input VAT, and receives goods into stock at landed cost." size="md">
        <div class="ui-stack">
          <div class="choice"><label><input v-model="receiveAll" type="radio" :value="true" /> All goods have arrived</label><label><input v-model="receiveAll" type="radio" :value="false" /> Only part has arrived</label></div>
          <template v-if="!receiveAll">
            <div v-for="l in p.lines" :key="l.id" class="qline"><span class="spacer">{{ l.productName }} <span class="muted">of {{ formatQuantity(l.quantity) }}</span></span><UiNumberInput v-model="partial[l.id]" style="width: 140px" :aria-label="`Received ${l.productName}`" /></div>
          </template>
        </div>
        <template #footer><UiButton @click="postOpen = false">Cancel</UiButton><UiButton variant="primary" :loading="post.isPending.value" @click="post.mutate(undefined)">Post purchase</UiButton></template>
      </UiModal>
      <UiModal v-model:open="receiveOpen" title="Receive goods" size="md">
        <div v-for="l in p.lines.filter((x) => Number(x.receivedQuantity) < Number(x.quantity))" :key="l.id" class="qline"><span class="spacer">{{ l.productName }} <span class="muted">{{ formatQuantity(Number(l.quantity) - Number(l.receivedQuantity)) }} outstanding</span></span><UiNumberInput v-model="receiving[l.id]" style="width: 140px" :aria-label="`Receive ${l.productName}`" /></div>
        <template #footer><UiButton @click="receiveOpen = false">Cancel</UiButton><UiButton variant="primary" :loading="receive.isPending.value" @click="receive.mutate(undefined)">Receive</UiButton></template>
      </UiModal>
      <UiModal v-model:open="returnOpen" title="Return to supplier" description="Stock leaves at moving-average cost; the supplier credit reduces what you owe." size="md">
        <div class="ui-stack">
          <div v-for="l in p.lines.filter((x) => Number(x.receivedQuantity) > Number(x.returnedQuantity))" :key="l.id" class="qline"><span class="spacer">{{ l.productName }} <span class="muted">{{ formatQuantity(Number(l.receivedQuantity) - Number(l.returnedQuantity)) }} returnable</span></span><UiNumberInput v-model="ret.qty[l.id]" style="width: 140px" :aria-label="`Return ${l.productName}`" /></div>
          <div class="form-grid">
            <UiFormField label="Return date"><template #default="{ id: fid }"><UiDatePicker :id="fid" v-model="ret.returnDate" /></template></UiFormField>
            <UiFormField label="Reason" required><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="ret.reason" /></template></UiFormField>
          </div>
        </div>
        <template #footer><UiButton @click="returnOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!ret.reason" :loading="doReturn.isPending.value" @click="doReturn.mutate(undefined)">Record return</UiButton></template>
      </UiModal>
      <UiModal v-model:open="payOpen" title="Record supplier payment" :description="`Balance due ${money(p.balanceDue)}`" size="sm">
        <div class="ui-stack">
          <UiFormField label="Pay from" required><template #default="{ id: fid }"><UiSelect :id="fid" v-model="pay.cashAccountId" :options="cash.options.value" /></template></UiFormField>
          <div class="form-grid">
            <UiFormField label="Amount" required><template #default="{ id: fid }"><UiCurrencyInput :id="fid" v-model="pay.amount" :currency="p.currency" /></template></UiFormField>
            <UiFormField label="Date"><template #default="{ id: fid }"><UiDatePicker :id="fid" v-model="pay.paymentDate" /></template></UiFormField>
          </div>
          <UiFormField v-if="p.currency !== session.currency" :label="`Payment rate (1 ${p.currency})`" hint="Blank = bill rate; differences post to exchange gain/loss"><template #default="{ id: fid }"><UiNumberInput :id="fid" v-model="pay.exchangeRate" :decimals="6" /></template></UiFormField>
          <UiFormField label="Reference"><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="pay.reference" /></template></UiFormField>
        </div>
        <template #footer><UiButton @click="payOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!pay.cashAccountId || !pay.amount" :loading="doPay.isPending.value" @click="doPay.mutate(undefined)">Record payment</UiButton></template>
      </UiModal>
    </template>
    <UiSkeleton v-else height="400px" />
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-4); }
.journal-link { display: inline-block; margin-top: var(--space-4); font-size: var(--text-sm); }
.hist { list-style: none; margin: 0; padding: 0; }
.hist li { display: flex; align-items: center; gap: var(--space-2); padding: 10px var(--space-5); border-bottom: 1px solid var(--border); font-size: var(--text-sm); }
.hist li:last-child { border-bottom: 0; }
.hist svg { width: 15px; height: 15px; color: var(--text-subtle); }
.hist .muted { margin-left: auto; }
.choice { display: flex; flex-direction: column; gap: var(--space-2); }
.choice label { display: flex; gap: var(--space-2); align-items: center; cursor: pointer; }
.qline { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
</style>
