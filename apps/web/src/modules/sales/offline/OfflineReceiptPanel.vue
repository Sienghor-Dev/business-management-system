<script setup lang="ts">
import { formatDateTime, formatMoney, formatQuantity } from '@bms/ui';
import { useSession } from '@/app/session';
import type { OfflineReceipt } from './queue';

/** Receipt of a sale kept on the device: provisional number; the sale number arrives when it syncs. */
defineProps<{ receipt: OfflineReceipt; businessName: string }>();
const session = useSession();
const methodLabel: Record<string, string> = { cash: 'Cash', card: 'Card', bank_transfer: 'Bank transfer', qr: 'KHQR', other: 'Other' };
</script>
<template>
  <div class="receipt offline-receipt">
    <header class="receipt__head">
      <strong class="receipt__biz">{{ businessName }}</strong>
      <span class="muted">Offline receipt {{ receipt.ref }}</span>
      <span class="muted">{{ formatDateTime(receipt.soldAt, session.timezone) }} · {{ receipt.cashierName }}</span>
      <span v-if="receipt.customerName" class="muted">Customer: {{ receipt.customerName }}</span>
    </header>
    <table>
      <tbody>
        <tr v-for="(l, i) in receipt.lines" :key="i">
          <td>
            <div>{{ l.name }}</div>
            <div v-if="l.options" class="muted">{{ l.options }}</div>
            <div v-if="l.note" class="muted">“{{ l.note }}”</div>
            <div class="muted">{{ formatQuantity(l.quantity) }} × {{ formatMoney(l.unitPrice, receipt.currency) }}<template v-if="Number(l.discount)"> · −{{ formatMoney(l.discount, receipt.currency) }}</template></div>
            <div v-if="l.promotionName" class="muted">{{ l.promotionName }}</div>
          </td>
          <td class="amt">{{ formatMoney(l.lineTotal, receipt.currency) }}</td>
        </tr>
      </tbody>
    </table>
    <dl>
      <dt>Subtotal</dt><dd>{{ formatMoney(receipt.subtotal, receipt.currency) }}</dd>
      <template v-if="Number(receipt.discountTotal)"><dt>Discount</dt><dd>−{{ formatMoney(receipt.discountTotal, receipt.currency) }}</dd></template>
      <template v-if="Number(receipt.taxTotal)"><dt>VAT</dt><dd>{{ formatMoney(receipt.taxTotal, receipt.currency) }}</dd></template>
      <dt class="total">Total</dt><dd class="total">{{ formatMoney(receipt.total, receipt.currency) }}</dd>
      <template v-if="receipt.totalInSecond && receipt.secondCurrency"><dt>Total in {{ receipt.secondCurrency }}</dt><dd>{{ formatMoney(receipt.totalInSecond, receipt.secondCurrency) }}</dd></template>
      <template v-for="(p, i) in receipt.payments" :key="i"><dt>{{ methodLabel[p.method] ?? p.method }}</dt><dd>{{ formatMoney(p.amount, p.currency) }}</dd></template>
      <template v-if="receipt.change.length"><dt>Change</dt><dd>{{ receipt.change.map((c) => formatMoney(c.amount, c.currency)).join(' + ') }}</dd></template>
    </dl>
    <p class="muted note">Made offline. The sale number is given when the till reconnects.</p>
  </div>
</template>
<style scoped>
.receipt { font-family: var(--font-mono); font-size: 12.5px; line-height: 1.5; color: var(--text); max-width: 340px; margin: 0 auto; }
.receipt__head { display: flex; flex-direction: column; align-items: center; text-align: center; padding-bottom: var(--space-3); border-bottom: 1px dashed var(--border-strong); }
.receipt__biz { font-family: var(--font-sans); font-size: 16px; }
table { width: 100%; border-collapse: collapse; margin: var(--space-2) 0; }
td { padding: 4px 0; vertical-align: top; }
.amt { text-align: right; white-space: nowrap; padding-left: var(--space-3); }
dl { display: grid; grid-template-columns: 1fr auto; gap: 2px var(--space-3); margin: 0; padding-top: var(--space-2); border-top: 1px dashed var(--border-strong); }
dd { margin: 0; text-align: right; }
.total { font-weight: 700; font-size: 14px; }
.muted { color: var(--text-muted); }
.note { text-align: center; margin: var(--space-3) 0 0; font-size: 11.5px; }
</style>
