<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Ban, Undo2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCheckbox, UiFormField, UiModal, UiNumberInput, UiSelect, UiTextarea, formatMoney, formatQuantity, useToast } from '@bms/ui';
import { dec, div, mul } from '@bms/shared';
import { useSession } from '@/app/session';
import { pending, recentSales, refundOffline, voidOffline, voidQueued, type QueuedSale, type RecentSale } from './queue';

/**
 * Offline: the sales this till made today — those still waiting to be sent, and those already on the
 * server — so a cashier can void or refund one without the connection. Voids and refunds are sent, in
 * order, when it returns (docs/plans/offline-more.md).
 */
const open = defineModel<boolean>('open', { required: true });
const session = useSession();
const toast = useToast();
const canVoid = computed(() => session.can('sales.void'));
const canRefund = computed(() => session.can('sales.refund'));
const waiting = computed(() => pending.value.filter((q) => (q.kind ?? 'sale') === 'sale'));
const today = new Intl.DateTimeFormat('en-CA', { timeZone: session.organization?.timezone ?? 'Asia/Phnom_Penh' }).format(new Date());
const recent = computed(() => recentSales.value.filter((r) => r.businessDate === today));
const time = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const refundable = (r: RecentSale) => !r.voidedOffline && r.lines.some((l) => Number(l.quantity) > Number(l.refunded));
const touched = (r: RecentSale) => r.voidedOffline || r.lines.some((l) => Number(l.refunded) > 0);

// Void: a reason, then the sale (waiting or on the server) is voided as of now.
const voiding = ref<{ queued?: QueuedSale; recent?: RecentSale; label: string } | null>(null);
const voidReason = ref('');
function startVoid(target: { queued?: QueuedSale; recent?: RecentSale; label: string }) {
  voidReason.value = '';
  voiding.value = target;
}
async function doVoid() {
  const v = voiding.value;
  if (!v || !voidReason.value.trim()) return;
  if (v.queued) await voidQueued(v.queued, voidReason.value.trim());
  else if (v.recent) await voidOffline(v.recent, voidReason.value.trim());
  toast.success(`${v.label} voided`, 'It is sent when the connection returns.');
  voiding.value = null;
}

// Refund: items from a sale already on the server.
const refunding = ref<RecentSale | null>(null);
const refund = reactive({ reason: '', restock: true, method: 'cash', qty: {} as Record<string, string> });
function startRefund(r: RecentSale) {
  Object.assign(refund, { reason: '', restock: true, method: 'cash', qty: Object.fromEntries(r.lines.map((l) => [l.id, ''])) });
  refunding.value = r;
}
const refundLines = computed(() => Object.entries(refund.qty).filter(([, v]) => Number(v) > 0).map(([saleLineId, quantity]) => ({ saleLineId, quantity: String(quantity) })));
const tooMany = computed(() => refunding.value?.lines.some((l) => Number(refund.qty[l.id] || 0) > Number(l.quantity) - Number(l.refunded)) ?? false);
const estimate = computed(() =>
  refundLines.value.reduce((s, r) => {
    const l = refunding.value!.lines.find((x) => x.id === r.saleLineId)!;
    return s.plus(div(mul(l.lineTotal, r.quantity), l.quantity));
  }, dec(0)),
);
async function doRefund() {
  const r = refunding.value;
  if (!r || !refundLines.value.length || !refund.reason.trim() || tooMany.value) return;
  await refundOffline(r, { reason: refund.reason.trim(), restock: refund.restock, method: refund.method, lines: refundLines.value, amount: estimate.value.toFixed(4) });
  toast.success(`Refund on ${r.saleNo} saved`, 'It is sent when the connection returns.');
  refunding.value = null;
}
</script>
<template>
  <UiModal v-model:open="open" title="Sales on this device" description="Today's sales from this till. Voids and refunds made offline are sent when the connection returns." size="lg">
    <div class="ds">
      <p v-if="!waiting.length && !recent.length" class="muted">No sales from this till today.</p>
      <section v-if="waiting.length">
        <h3 class="ds__h">Waiting to send</h3>
        <ul class="ds__list">
          <li v-for="q in waiting" :key="q.key" class="ds__row" :data-ref="q.ref">
            <span class="ds__main"><strong class="mono">{{ q.ref }}</strong><span class="muted"> · {{ time(q.soldAt) }}<template v-if="q.receipt?.customerName"> · {{ q.receipt.customerName }}</template></span></span>
            <span class="tabular" :class="{ struck: q.receipt?.voided }">{{ formatMoney(q.total, q.currency) }}</span>
            <span v-if="q.receipt?.voided" class="tag">Voided</span>
            <UiButton v-else-if="canVoid" size="sm" :icon="Ban" @click="startVoid({ queued: q, label: q.ref })">Void</UiButton>
          </li>
        </ul>
      </section>
      <section v-if="recent.length">
        <h3 class="ds__h">Recorded</h3>
        <ul class="ds__list">
          <li v-for="r in recent" :key="r.id" class="ds__row" :data-ref="r.saleNo">
            <span class="ds__main"><strong class="mono">{{ r.saleNo }}</strong><span class="muted"> · {{ time(r.completedAt) }}<template v-if="r.customerName"> · {{ r.customerName }}</template></span></span>
            <span class="tabular" :class="{ struck: r.voidedOffline }">{{ formatMoney(r.total, r.currency) }}</span>
            <span v-if="r.voidedOffline" class="tag">Voided</span>
            <template v-else>
              <UiButton v-if="canRefund && refundable(r)" size="sm" :icon="Undo2" @click="startRefund(r)">Refund</UiButton>
              <UiButton v-if="canVoid && !touched(r)" size="sm" :icon="Ban" @click="startVoid({ recent: r, label: r.saleNo })">Void</UiButton>
            </template>
          </li>
        </ul>
      </section>
    </div>
    <template #footer><UiButton @click="open = false">Close</UiButton></template>
  </UiModal>

  <UiModal :open="!!voiding" :title="`Void ${voiding?.label ?? ''}?`" description="Stock comes back and the sale no longer counts. Give the money back to the customer." size="sm" @update:open="(v) => !v && (voiding = null)">
    <UiFormField label="Reason" required><template #default="{ id }"><UiTextarea :id="id" v-model="voidReason" :rows="2" maxlength="300" /></template></UiFormField>
    <template #footer>
      <UiButton @click="voiding = null">Cancel</UiButton>
      <UiButton variant="danger" :disabled="!voidReason.trim()" @click="doVoid">Void sale</UiButton>
    </template>
  </UiModal>

  <UiModal :open="!!refunding" title="Refund items" :description="refunding ? `Choose quantities to return from ${refunding.saleNo}` : ''" size="lg" @update:open="(v) => !v && (refunding = null)">
    <div v-if="refunding" class="ui-stack">
      <div v-for="l in refunding.lines" :key="l.id" class="ds__line">
        <span class="ds__main"><span class="cell-title">{{ l.name }}</span><span class="cell-sub"> · {{ formatQuantity(Number(l.quantity) - Number(l.refunded)) }} refundable</span></span>
        <UiNumberInput v-model="refund.qty[l.id]" :disabled="Number(l.quantity) <= Number(l.refunded)" style="width: 140px" :aria-label="`Refund quantity ${l.name}`" />
      </div>
      <UiFormField label="Refund method"><template #default="{ id }"><UiSelect :id="id" v-model="refund.method" :options="[{ value: 'cash', label: 'Cash' }, { value: 'card', label: 'Card' }, { value: 'bank_transfer', label: 'Bank transfer' }, { value: 'qr', label: 'KHQR' }]" /></template></UiFormField>
      <UiCheckbox v-model="refund.restock" label="Return items to stock" description="Untick for damaged goods" />
      <UiAlert v-if="tooMany" tone="danger">More than can still be refunded.</UiAlert>
      <UiFormField label="Reason" required><template #default="{ id }"><UiTextarea :id="id" v-model="refund.reason" :rows="2" maxlength="300" /></template></UiFormField>
    </div>
    <template #footer>
      <span class="muted ds__est">≈ {{ refunding ? formatMoney(estimate.toFixed(4), refunding.currency) : '' }}</span>
      <UiButton @click="refunding = null">Cancel</UiButton>
      <UiButton variant="primary" :disabled="!refundLines.length || !refund.reason.trim() || tooMany" @click="doRefund">Refund</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.ds { display: flex; flex-direction: column; gap: var(--space-4); }
.ds__h { font-size: var(--text-sm); font-weight: 600; margin: 0 0 var(--space-2); color: var(--text-muted); }
.ds__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.ds__row, .ds__line { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-2) 0; border-bottom: 1px solid var(--border); }
.ds__main { flex: 1; min-width: 0; }
.ds__est { margin-right: auto; }
.struck { text-decoration: line-through; color: var(--text-muted); }
.tag { font-size: var(--text-xs); padding: 2px 8px; border-radius: 999px; background: var(--surface-sunken, var(--surface-2)); }
</style>
