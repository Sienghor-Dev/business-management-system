<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue';
import { Maximize } from 'lucide-vue-next';
import { formatMoney, formatQuantity } from '@bms/ui';
import { useSession } from '@/app/session';
import { openDisplayChannel, type DisplayMessage } from './customer-display';

/** What the customer sees: shown on a second screen, sent by the till on this computer. */
const session = useSession();
const state = ref<DisplayMessage>({ kind: 'idle', business: session.organization?.name ?? '' });
const channel = openDisplayChannel(session.organizationId ?? 'none', (m) => {
  if (m.kind !== 'hello') state.value = m;
});
channel.post({ kind: 'hello' });
onBeforeUnmount(() => channel.close());
const fullscreen = () => void document.documentElement.requestFullscreen?.().catch(() => undefined);
</script>
<template>
  <div class="cd" @dblclick="fullscreen">
    <button type="button" class="cd__fs" aria-label="Full screen" @click="fullscreen"><Maximize /></button>
    <template v-if="state.kind === 'cart'">
      <header class="cd__head"><span>{{ state.business }}</span><span v-if="state.customerName" class="cd__who">{{ state.customerName }}</span></header>
      <ul class="cd__lines" aria-label="Items">
        <li v-for="(l, i) in state.lines" :key="i">
          <span class="cd__qty tabular">{{ formatQuantity(l.quantity) }}×</span>
          <span class="cd__name">{{ l.name }}<span v-if="l.detail" class="cd__detail">{{ l.detail }}</span></span>
          <span class="tabular">{{ formatMoney(l.lineTotal, state.currency) }}</span>
        </li>
      </ul>
      <footer class="cd__foot">
        <div v-if="Number(state.discountTotal)" class="cd__row"><span>Discount</span><span class="tabular">−{{ formatMoney(state.discountTotal, state.currency) }}</span></div>
        <div v-if="Number(state.taxTotal)" class="cd__row"><span>Tax</span><span class="tabular">{{ formatMoney(state.taxTotal, state.currency) }}</span></div>
        <div class="cd__total" role="status"><span>Total</span><strong class="tabular">{{ formatMoney(state.total, state.currency) }}</strong></div>
        <div v-if="state.totalInSecond && state.secondCurrency" class="cd__second tabular">{{ formatMoney(state.totalInSecond, state.secondCurrency) }}</div>
      </footer>
    </template>
    <div v-else-if="state.kind === 'paid'" class="cd__center" role="status">
      <p class="cd__big">Thank you!</p>
      <p class="cd__muted">Paid {{ state.paid.map((p) => formatMoney(p.amount, p.currency)).join(' + ') }}</p>
      <p v-if="state.change.some((c) => Number(c.amount))" class="cd__change">Change {{ state.change.filter((c) => Number(c.amount)).map((c) => formatMoney(c.amount, c.currency)).join(' + ') }}</p>
    </div>
    <div v-else class="cd__center">
      <p class="cd__big">{{ state.kind === 'idle' ? state.business : '' }}</p>
      <p class="cd__muted">Welcome</p>
    </div>
  </div>
</template>
<style scoped>
.cd { min-height: 100dvh; display: flex; flex-direction: column; background: var(--surface); color: var(--text); font-size: clamp(18px, 2.4vw, 28px); position: relative; }
.cd__fs { position: absolute; top: 12px; right: 12px; border: 0; background: transparent; color: var(--text-muted); opacity: 0.4; cursor: pointer; }
.cd__fs svg { width: 20px; height: 20px; }
.cd__head { display: flex; justify-content: space-between; padding: 0.8em 1.2em; border-bottom: 1px solid var(--border); font-weight: 600; }
.cd__who { color: var(--text-muted); font-weight: 400; margin-right: 2em; }
.cd__lines { list-style: none; margin: 0; padding: 0.4em 1.2em; flex: 1; overflow: auto; }
.cd__lines li { display: grid; grid-template-columns: 3.5em 1fr auto; gap: 0.6em; padding: 0.4em 0; border-bottom: 1px solid var(--border); }
.cd__qty { color: var(--text-muted); }
.cd__detail { display: block; font-size: 0.7em; color: var(--text-muted); }
.cd__foot { padding: 0.8em 1.2em 1.2em; border-top: 2px solid var(--border); background: var(--surface-sunken, var(--bg)); }
.cd__row { display: flex; justify-content: space-between; font-size: 0.8em; color: var(--text-muted); }
.cd__total { display: flex; justify-content: space-between; align-items: baseline; font-size: 1.6em; margin-top: 0.2em; }
.cd__second { text-align: right; color: var(--text-muted); }
.cd__center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 0.3em; }
.cd__big { font-size: 2.2em; font-weight: 700; margin: 0; }
.cd__muted { color: var(--text-muted); margin: 0; }
.cd__change { font-size: 1.6em; font-weight: 700; margin: 0.4em 0 0; color: var(--primary-text); }
</style>
