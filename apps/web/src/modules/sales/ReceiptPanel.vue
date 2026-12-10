<script setup lang="ts">
import { computed } from 'vue';
import { UiSkeleton, formatDateTime, formatMoney, formatQuantity } from '@bms/ui';
import { add, dec, mul, sub } from '@bms/shared';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { optionLabel } from './option-label';
import type { ReceiptData as Receipt, SaleLineOption } from '@/app/types';

const props = defineProps<{ saleId: string; compact?: boolean }>();
const q = useApiQuery(computed(() => ['sales', 'receipt', props.saleId]), () => api.get<{ data: Receipt }>(`/sales/${props.saleId}/receipt`).then((r) => r.data));
const r = computed(() => q.data.value);
/** "Large +2,000 ៛ · Pearls +1,500 ៛": item options as sold, with their price changes. */
const optionsText = (opts: SaleLineOption[], currency: string) =>
  opts.map((o) => { const name = optionLabel(o.groupName, o.optionName); return Number(o.priceDelta) ? `${name} ${Number(o.priceDelta) > 0 ? '+' : '−'}${formatMoney(String(Math.abs(Number(o.priceDelta))), currency)}` : name; }).join(' · ');
/** "1 USD = 4,100 ៛", whichever way round the sale stored the rate. */
const rateLabel = computed(() => {
  const s = r.value?.sale;
  if (!s?.secondRate || !s.secondCurrency) return '';
  return s.secondCurrency === 'USD' ? `1 USD = ${formatMoney(s.secondRate, s.currency)}` : `1 ${s.currency} = ${formatMoney(dec(1).div(s.secondRate).round(2).toString(), s.secondCurrency)}`;
});
const methodLabel: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', qr: 'KHQR', credit: 'On account', other: 'Other' };
defineExpose({ loaded: computed(() => !!r.value) });
</script>
<template>
  <div v-if="r" class="receipt" :class="{ compact }">
    <header class="receipt__head">
      <strong class="receipt__biz">{{ r.business.name }}</strong>
      <span v-if="r.business.legalName && r.business.legalName !== r.business.name">{{ r.business.legalName }}</span>
      <span v-if="r.business.address">{{ r.business.address }}</span>
      <span v-if="r.business.phone">Tel {{ r.business.phone }}</span>
      <span v-if="r.business.taxId">VATTIN {{ r.business.taxId }}</span>
      <p v-if="r.header" class="receipt__note">{{ r.header }}</p>
    </header>
    <div class="receipt__meta">
      <span>{{ r.sale.saleNo }}</span><span>{{ formatDateTime(r.sale.completedAt, r.timezone) }}</span>
      <span>Cashier: {{ r.sale.cashierName }}</span><span>{{ r.sale.locationName }}</span>
      <strong v-if="r.sale.bill" class="receipt__bill">{{ r.sale.bill.label }}</strong>
    </div>
    <p v-if="r.sale.status === 'voided'" class="receipt__void">VOIDED — {{ r.sale.voidReason }}</p>
    <table class="receipt__lines">
      <tbody>
        <tr v-for="l in r.sale.lines" :key="l.id">
          <td>
            <div>{{ l.productName }}</div>
            <div v-if="l.options?.length" class="sub">{{ optionsText(l.options, r.sale.currency) }}</div>
            <div v-if="l.note" class="sub">“{{ l.note }}”</div>
            <div class="sub">{{ formatQuantity(l.quantity) }} × {{ formatMoney(l.unitPrice, r.sale.currency) }}<template v-if="l.priceCurrency && l.originalUnitPrice"> ({{ formatMoney(l.originalUnitPrice, l.priceCurrency) }})</template><template v-if="Number(l.discountAmount)"> · −{{ formatMoney(l.discountAmount, r.sale.currency) }}</template></div>
            <div v-if="l.promotionName" class="sub">{{ l.promotionName }}: −{{ formatMoney(l.promotionDiscount, r.sale.currency) }}</div>
          </td>
          <td class="amt">{{ formatMoney(l.lineTotal, r.sale.currency) }}</td>
        </tr>
      </tbody>
    </table>
    <dl class="receipt__sums">
      <div><dt>Subtotal</dt><dd>{{ formatMoney(r.sale.subtotal, r.sale.currency) }}</dd></div>
      <div v-if="Number(sub(r.sale.discountTotal, r.sale.loyaltyDiscount ?? 0))"><dt>Discount</dt><dd>−{{ formatMoney(sub(r.sale.discountTotal, r.sale.loyaltyDiscount ?? 0).toString(), r.sale.currency) }}</dd></div>
      <div v-if="Number(r.sale.loyaltyDiscount)"><dt>Points used ({{ r.sale.loyaltyPointsRedeemed }})</dt><dd>−{{ formatMoney(r.sale.loyaltyDiscount!, r.sale.currency) }}</dd></div>
      <div v-if="Number(r.sale.taxTotal)"><dt>VAT {{ r.sale.pricesIncludeTax ? '(included)' : '' }}</dt><dd>{{ formatMoney(r.sale.taxTotal, r.sale.currency) }}</dd></div>
      <div class="total"><dt>Total</dt><dd>{{ formatMoney(r.sale.total, r.sale.currency) }}</dd></div>
      <template v-if="Number(r.sale.tipAmount)">
        <div><dt>Tip</dt><dd>{{ formatMoney(r.sale.tipAmount!, r.sale.currency) }}</dd></div>
        <div><dt>Paid with tip</dt><dd>{{ formatMoney(add(r.sale.total, r.sale.tipAmount!).toFixed(4), r.sale.currency) }}</dd></div>
      </template>
      <div v-if="r.sale.totalInSecond && r.sale.secondCurrency" class="alt"><dt>Total in {{ r.sale.secondCurrency }}<span class="rate">{{ rateLabel }}</span></dt><dd>{{ formatMoney(r.sale.totalInSecond, r.sale.secondCurrency) }}</dd></div>
      <div v-for="p in r.sale.payments" :key="p.id"><dt>{{ methodLabel[p.method] ?? p.method }}<template v-if="p.currency !== r.sale.currency"> ({{ formatMoney(p.amount, p.currency) }})</template></dt><dd>{{ formatMoney(p.currency === r.sale.currency ? p.amount : mul(p.amount, p.exchangeRate).toFixed(4), r.sale.currency) }}</dd></div>
      <div v-if="r.sale.change?.length"><dt>Change</dt><dd>{{ r.sale.change.map((c) => formatMoney(c.amount, c.currency)).join(' + ') }}</dd></div>
      <div v-else-if="Number(r.sale.changeDue)"><dt>Change</dt><dd>{{ formatMoney(r.sale.changeDue, r.sale.currency) }}</dd></div>
      <div v-if="Number(r.sale.refundedTotal)"><dt>Refunded</dt><dd>−{{ formatMoney(r.sale.refundedTotal, r.sale.currency) }}</dd></div>
    </dl>
    <p v-if="r.sale.loyaltyPointsEarned && r.sale.status === 'completed'" class="receipt__points">You earned {{ r.sale.loyaltyPointsEarned.toLocaleString() }} point{{ r.sale.loyaltyPointsEarned === 1 ? '' : 's' }}</p>
    <footer class="receipt__foot">{{ r.footer }}</footer>
  </div>
  <UiSkeleton v-else :lines="8" />
</template>
<style scoped>
.receipt { font-family: var(--font-mono); font-size: 12.5px; line-height: 1.5; color: var(--text); max-width: 340px; margin: 0 auto; padding: var(--space-4); background: var(--surface); border: 1px dashed var(--border-strong); border-radius: var(--radius-md); }
.receipt.compact { border: 0; padding: 0; }
.receipt__points { margin: var(--space-2) 0 0; text-align: center; font-weight: 600; }
.receipt__head { display: flex; flex-direction: column; align-items: center; text-align: center; padding-bottom: var(--space-3); border-bottom: 1px dashed var(--border-strong); }
.receipt__biz { font-family: var(--font-sans); font-size: 16px; }
.receipt__note { margin-top: 6px; white-space: pre-line; }
.receipt__meta { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 0 12px; padding: var(--space-2) 0; border-bottom: 1px dashed var(--border-strong); }
.receipt__meta span:nth-child(even) { text-align: right; }
.receipt__bill { grid-column: 1 / -1; }
.receipt__void { text-align: center; font-weight: 700; color: var(--danger-text); padding: 6px 0; }
.receipt__lines { width: 100%; border-collapse: collapse; margin: var(--space-2) 0; }
.receipt__lines td { padding: 4px 0; vertical-align: top; }
.receipt__lines .sub { color: var(--text-muted); font-size: 11.5px; }
.amt { text-align: right; white-space: nowrap; padding-left: 12px !important; }
.receipt__sums { margin: 0; border-top: 1px dashed var(--border-strong); padding-top: var(--space-2); }
.receipt__sums div { display: flex; justify-content: space-between; }
.receipt__sums dd { margin: 0; }
.receipt__sums .total { font-weight: 700; font-size: 15px; padding: 4px 0; }
.receipt__sums .alt { padding-bottom: 4px; }
.receipt__sums .alt dt { display: flex; flex-direction: column; }
.receipt__sums .rate { font-size: 11px; color: var(--text-muted); }
.receipt__foot { text-align: center; padding-top: var(--space-3); margin-top: var(--space-2); border-top: 1px dashed var(--border-strong); white-space: pre-line; }
@media print { .receipt { border: 0; max-width: 80mm; color: #000; background: #fff; } }
</style>
