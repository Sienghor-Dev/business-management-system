<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Ban, Printer, Send, Undo2 } from 'lucide-vue-next';
import { usePrinters } from '../hardware/printers';
import { UiAlert, UiButton, UiCard, UiCheckbox, UiDataTable, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiSkeleton, UiStatusBadge, UiTextarea, formatDateTime, formatMoney, formatQuantity, useConfirm, useToast } from '@bms/ui';
import { dec, div, mul } from '@bms/shared';
import { api, errorMessage } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import { optionLabel } from './option-label';
import type { SaleDetail, SaleLineOption } from '@/app/types';
import ReceiptPanel from './ReceiptPanel.vue';

const route = useRoute();
const session = useSession();
const confirm = useConfirm();
const id = computed(() => route.params.id as string);
const q = useApiQuery(computed(() => ['sales', 'detail', id.value]), () => api.get<{ data: SaleDetail }>(`/sales/${id.value}`).then((r) => r.data));
const sale = computed(() => q.data.value);
const today = computed(() => new Intl.DateTimeFormat('en-CA', { timeZone: session.timezone }).format(new Date()));
// Customer payments recorded after the sale (amountPaid above what was tendered at the till) block a void (audit F-08).
const paidAtTill = computed(() => (sale.value?.payments ?? []).filter((p) => p.method !== 'credit').reduce((s, p) => s.plus(p.amountApplied), dec(0)));
const hasCustomerPayments = computed(() => !!sale.value && dec(sale.value.amountPaid).gt(paidAtTill.value));
const canVoid = computed(() => sale.value?.status === 'completed' && sale.value.businessDate === today.value && !Number(sale.value.refundedTotal) && !hasCustomerPayments.value);
const refundPaidOut = (r: SaleDetail['refunds'][number]) => dec(r.total).minus(r.receivableCredit ?? '0');
const refundable = computed(() => sale.value?.status === 'completed' && sale.value.lines.some((l) => Number(l.quantity) > Number(l.refundedQuantity)));

const voidSale = useApiMutation((reason: string) => api.post(`/sales/${id.value}/void`, { reason }), { success: 'Sale voided and stock restored', invalidate: [['sales'], ['products'], ['dashboard']] });
async function onVoid() {
  const r = await confirm({ title: `Void ${sale.value?.saleNo}?`, message: 'The sale is kept for audit, marked voided, and all items are returned to stock.', confirmLabel: 'Void sale', tone: 'danger', requireReason: true });
  if (r.confirmed) voidSale.mutate(r.reason);
}

const refundOpen = ref(false);
const refund = reactive({ reason: '', restock: true, method: 'cash', qty: {} as Record<string, string> });
function openRefund() {
  refund.reason = '';
  refund.restock = true;
  refund.qty = Object.fromEntries((sale.value?.lines ?? []).map((l) => [l.id, '']));
  refundOpen.value = true;
}
const refundLines = computed(() => Object.entries(refund.qty).filter(([, v]) => Number(v) > 0).map(([saleLineId, quantity]) => ({ saleLineId, quantity })));
const refundEstimate = computed(() => refundLines.value.reduce((s, r) => { const l = sale.value!.lines.find((x) => x.id === r.saleLineId)!; return s.plus(div(mul(l.lineTotal, r.quantity), l.quantity)); }, dec(0)));
const doRefund = useApiMutation(() => api.post(`/sales/${id.value}/refunds`, { reason: refund.reason, restock: refund.restock, method: refund.method, lines: refundLines.value }), {
  success: 'Refund recorded',
  invalidate: [['sales'], ['products'], ['dashboard']],
  onSuccess: () => (refundOpen.value = false),
});
const methodLabel: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', qr: 'KHQR', credit: 'On account', other: 'Other' };
const toast = useToast();
const printers = usePrinters();
/** On the receipt printer when this device has one (Advanced POS), otherwise the print dialog. */
function print() {
  if (printers.receiptReady.value) {
    void printers.printReceipt(id.value).then((done) => done && toast.success('Receipt printed'));
    return;
  }
  window.open(`/sales/${id.value}/receipt?print=1`, '_blank', 'noopener');
}
/** The receipt as a Telegram message to the sale's customer (Pro, when the customer joined the business's bot). */
const sendingTelegram = ref(false);
async function sendTelegram() {
  sendingTelegram.value = true;
  try {
    await api.post(`/sales/${id.value}/telegram-receipt`);
    toast.success('Receipt sent on Telegram', sale.value?.customerName ?? undefined);
  } catch (e) {
    toast.error('Receipt not sent', errorMessage(e));
  } finally {
    sendingTelegram.value = false;
  }
}
const OFFLINE_FLAG: Record<string, string> = {
  stock_below_zero: 'stock went below zero',
  price_changed: 'a price changed while offline',
  total_differs: 'the total differs from what the till charged',
  register_closed: 'the register was closed before it synced',
  points_short: 'the customer no longer had the points used',
  void_failed: 'it was voided on the till but could not be voided when it synced',
};
</script>
<template>
  <div class="page">
    <template v-if="sale">
      <UiPageHeader :title="sale.saleNo" :description="`${formatDateTime(sale.completedAt, session.timezone)} · ${sale.cashierName} · ${sale.locationName}${sale.bill ? ` · ${sale.bill.label}` : ''}`" :breadcrumbs="[{ label: 'Sales', to: '/sales' }, { label: sale.saleNo }]">
        <template #badge><UiStatusBadge :status="sale.status" /></template>
        <template #actions>
          <UiButton :icon="Printer" @click="print">Receipt</UiButton>
          <UiButton v-if="sale.customerId && session.hasFeature('crm.messaging')" :icon="Send" :loading="sendingTelegram" @click="sendTelegram">Send on Telegram</UiButton>
          <UiPermissionGate permission="sales.refund"><UiButton v-if="refundable" :icon="Undo2" @click="openRefund">Refund</UiButton></UiPermissionGate>
          <UiPermissionGate permission="sales.void"><UiButton v-if="canVoid" variant="danger" :icon="Ban" :loading="voidSale.isPending.value" @click="onVoid">Void sale</UiButton></UiPermissionGate>
        </template>
      </UiPageHeader>
      <p v-if="sale.customerId || sale.loyaltyPointsEarned || sale.loyaltyPointsRedeemed" class="who mb">
        <template v-if="sale.customerId && session.can('customers.view')">Customer <RouterLink :to="`/customers/${sale.customerId}`">{{ sale.customerName }}</RouterLink></template>
        <template v-else-if="sale.customerName">Customer {{ sale.customerName }}</template>
        <template v-if="sale.loyaltyPointsRedeemed"> · used {{ sale.loyaltyPointsRedeemed.toLocaleString() }} points</template>
        <template v-if="sale.loyaltyPointsEarned"> · earned {{ sale.loyaltyPointsEarned.toLocaleString() }} points</template>
      </p>
      <UiAlert v-if="sale.soldOffline" :tone="sale.offlineFlags?.length && !sale.offlineReviewedAt ? 'warning' : 'info'" :title="`Made offline as ${sale.offlineRef}`" class="mb">
        Sold {{ formatDateTime(sale.completedAt, session.timezone) }}, reached the server {{ formatDateTime(sale.syncedAt, session.timezone) }}.
        <template v-if="sale.offlineFlags?.length">
          To check: {{ sale.offlineFlags.map((f) => OFFLINE_FLAG[f] ?? f).join('; ') }}<template v-if="sale.offlineChargedTotal && Number(sale.offlineChargedTotal) !== Number(sale.total)"> (the till charged {{ formatMoney(sale.offlineChargedTotal, sale.currency) }})</template>.
          <template v-if="sale.offlineReviewedAt"> Checked {{ formatDateTime(sale.offlineReviewedAt, session.timezone) }}<template v-if="sale.offlineReviewNote">: {{ sale.offlineReviewNote }}</template>.</template>
          <RouterLink v-else-if="session.can('sales.offline_review')" to="/sales/offline-review">Review</RouterLink>
        </template>
      </UiAlert>
      <UiAlert v-if="sale.status === 'voided'" tone="danger" title="This sale was voided" class="mb">{{ sale.voidReason }} · {{ formatDateTime(sale.voidedAt, session.timezone) }}</UiAlert>
      <div class="split">
        <div class="ui-stack">
          <UiCard title="Items" flush>
            <UiDataTable :columns="[{ key: 'productName', label: 'Item' }, { key: 'quantity', label: 'Qty', align: 'right' }, { key: 'unitPrice', label: 'Price', align: 'right', hideBelow: 'sm' }, { key: 'discountAmount', label: 'Discount', align: 'right', hideBelow: 'md' }, { key: 'lineTotal', label: 'Total', align: 'right' }]" :rows="sale.lines">
              <template #cell-productName="{ row }"><div class="cell-title">{{ row.productName }}</div><div v-if="row.options?.length" class="cell-sub">{{ row.options.map((o: SaleLineOption) => optionLabel(o.groupName, o.optionName)).join(' · ') }}</div><div v-if="row.note" class="cell-sub note">“{{ row.note }}”</div><div v-if="row.ingredients?.length" class="cell-sub">Used {{ row.ingredients.map((i: { name: string; quantity: string }) => `${formatQuantity(i.quantity)} ${i.name}`).join(', ') }}</div><div class="cell-sub mono">{{ row.sku }}<template v-if="Number(row.refundedQuantity)"> · {{ formatQuantity(row.refundedQuantity) }} refunded</template></div></template>
              <template #cell-quantity="{ row }">{{ formatQuantity(row.quantity) }}</template>
              <template #cell-unitPrice="{ row }">{{ formatMoney(row.unitPrice, sale.currency) }}<div v-if="row.priceCurrency && row.originalUnitPrice" class="cell-sub">{{ formatMoney(row.originalUnitPrice, row.priceCurrency) }}</div></template>
              <template #cell-discountAmount="{ row }"><span class="muted">{{ Number(row.discountAmount) ? formatMoney(row.discountAmount, sale.currency) : '—' }}</span></template>
              <template #cell-lineTotal="{ row }">{{ formatMoney(row.lineTotal, sale.currency) }}</template>
            </UiDataTable>
          </UiCard>
          <UiCard v-if="sale.refunds.length" title="Refunds" flush>
            <UiDataTable :columns="[{ key: 'refundNo', label: 'Refund' }, { key: 'reason', label: 'Reason' }, { key: 'createdAt', label: 'Date', hideBelow: 'sm' }, { key: 'total', label: 'Amount', align: 'right' }]" :rows="sale.refunds" dense>
              <template #cell-refundNo="{ row }"><span class="mono">{{ row.refundNo }}</span><div class="cell-sub">{{ row.restock ? 'Restocked' : 'Not restocked' }}<template v-if="Number(row.receivableCredit)"> · {{ formatMoney(row.receivableCredit, sale.currency) }} credited to balance due</template><template v-if="refundPaidOut(row).gt(0)"> · {{ methodLabel[row.method] }}<template v-if="Number(row.receivableCredit)"> {{ formatMoney(refundPaidOut(row).toFixed(4), sale.currency) }}</template></template></div></template>
              <template #cell-createdAt="{ row }">{{ formatDateTime(row.createdAt, session.timezone) }}</template>
              <template #cell-total="{ row }"><span class="num-neg">−{{ formatMoney(row.total, sale.currency) }}</span></template>
            </UiDataTable>
          </UiCard>
        </div>
        <UiCard title="Receipt"><ReceiptPanel :sale-id="sale.id" compact /></UiCard>
      </div>
      <UiModal v-model:open="refundOpen" title="Refund items" :description="`Choose quantities to return from ${sale.saleNo}`" size="lg">
        <div class="ui-stack">
          <div v-for="l in sale.lines" :key="l.id" class="refund-line">
            <span class="spacer"><span class="cell-title">{{ l.productName }}<template v-if="l.options?.length"> ({{ l.options.map((o) => optionLabel(o.groupName, o.optionName)).join(', ') }})</template></span><span class="cell-sub"> · {{ formatQuantity(Number(l.quantity) - Number(l.refundedQuantity)) }} refundable</span></span>
            <UiNumberInput v-model="refund.qty[l.id]" :disabled="Number(l.quantity) <= Number(l.refundedQuantity)" style="width: 140px" :aria-label="`Refund quantity ${l.productName}`" />
          </div>
          <div class="form-grid">
            <UiFormField label="Refund method"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="refund.method" :options="[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' }, { value: 'qr', label: 'KHQR' }]" /></template></UiFormField>
            <div class="restock"><UiCheckbox v-model="refund.restock" label="Return items to stock" description="Untick for damaged goods" /></div>
          </div>
          <UiAlert v-if="Number(sale.balanceDue) > 0" tone="info">The customer still owes {{ formatMoney(sale.balanceDue, sale.currency) }} on this sale. The refund first reduces that balance; only the rest is paid out.</UiAlert>
          <UiFormField label="Reason" required><template #default="{ id: fid }"><UiTextarea :id="fid" v-model="refund.reason" :rows="2" /></template></UiFormField>
        </div>
        <template #footer>
          <span class="muted est">≈ {{ formatMoney(refundEstimate.toFixed(4), sale.currency) }}</span>
          <UiButton @click="refundOpen = false">Cancel</UiButton>
          <UiButton variant="primary" :disabled="!refundLines.length || !refund.reason.trim()" :loading="doRefund.isPending.value" @click="doRefund.mutate(undefined)">Refund</UiButton>
        </template>
      </UiModal>
    </template>
    <UiSkeleton v-else height="400px" />
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-4); }
.who { margin-top: 0; color: var(--text-muted); }
.refund-line { display: flex; align-items: center; gap: var(--space-3); padding-bottom: var(--space-2); border-bottom: 1px solid var(--border); }
.restock { display: flex; align-items: flex-end; padding-bottom: 6px; }
.est { margin-right: auto; }
</style>
