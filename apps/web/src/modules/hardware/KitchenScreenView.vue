<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ArrowLeft, Bell, BellOff, Check, Maximize, RotateCcw, Settings2 } from 'lucide-vue-next';
import { UiButton, UiCheckbox, UiEmptyState, UiModal, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { online } from '@/app/connectivity';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { KitchenStation, KitchenTicket } from '@/app/types';
import { usePrinters } from './printers';

/**
 * Kitchen screen (Pro): a tablet or screen in the kitchen shows the orders of its stations, oldest first, and
 * cooks tap Done (or press 1–9 on a bump bar) when an order is out. Done orders can be brought back for half
 * an hour. Stations are chosen per screen and kept on the device.
 */
const session = useSession();
const toast = useToast();
const printers = usePrinters();
const chosen = computed(() => printers.settings.value.screenStations);

const stations = useApiQuery(['kitchen-stations'], () => api.get<{ data: KitchenStation[] }>('/kitchen-stations').then((r) => r.data));
const screenStations = computed(() => (stations.data.value ?? []).filter((s) => s.display));
const picking = ref(false);
watch(screenStations, (list) => {
  // The first time: one screen station is chosen by itself; several, the user chooses.
  if (!chosen.value.length && list.length === 1) printers.settings.value.screenStations = [list[0]!.id];
  else if (!chosen.value.length && list.length > 1) picking.value = true;
}, { immediate: true });
function toggle(id: string, on: boolean) {
  const s = printers.settings.value;
  s.screenStations = on ? [...s.screenStations, id] : s.screenStations.filter((x) => x !== id);
}

interface Screen { stations: { id: string; name: string }[]; open: KitchenTicket[]; done: KitchenTicket[] }
const screen = useApiQuery(
  computed(() => ['kitchen-screen', chosen.value.join(',')]),
  () => api.get<{ data: Screen }>('/kitchen-screen', { stationIds: chosen.value.join(',') }).then((r) => r.data),
  { enabled: () => chosen.value.length > 0 && online.value, refetchInterval: 4_000 },
);
// Bumped here but not yet gone from the server's answer: hidden at once.
const hidden = ref(new Set<string>());
const open = computed(() => (screen.data.value?.open ?? []).filter((t) => !hidden.value.has(t.id)));
const done = computed(() => screen.data.value?.done ?? []);
const names = computed(() => (screen.data.value?.stations ?? []).map((s) => s.name).join(' · '));

// Time on the screen: how long each order has waited.
const now = ref(Date.now());
const clock = setInterval(() => (now.value = Date.now()), 1000);
const age = (t: KitchenTicket) => Math.max(0, Math.floor((now.value - new Date(t.createdAt).getTime()) / 1000));
const ageLabel = (t: KitchenTicket) => {
  const s = age(t);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};
const ageTone = (t: KitchenTicket) => (age(t) >= 20 * 60 ? 'late' : age(t) >= 10 * 60 ? 'slow' : '');
const qty = (q: string) => Number(q).toLocaleString();

// A short beep for each new order (after the screen has been touched once: browsers need that for sound).
const sound = ref(localStorage.getItem('bms.kitchen.sound') !== 'off');
watch(sound, (v) => localStorage.setItem('bms.kitchen.sound', v ? 'on' : 'off'));
let audio: AudioContext | null = null;
const seen = new Set<string>();
let primed = false;
watch(open, (list) => {
  const fresh = list.filter((t) => !seen.has(t.id));
  for (const t of list) seen.add(t.id);
  if (primed && fresh.length && sound.value) beep();
  primed = true;
});
function beep() {
  try {
    audio ??= new AudioContext();
    const o = audio.createOscillator();
    const g = audio.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.2, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.35);
    o.connect(g).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + 0.35);
  } catch {
    /* no sound on this device */
  }
}

async function bump(t: KitchenTicket) {
  hidden.value = new Set([...hidden.value, t.id]);
  try {
    await api.post(`/kitchen-tickets/${t.id}/bump`);
    await screen.refetch();
  } catch (e) {
    hidden.value.delete(t.id);
    hidden.value = new Set(hidden.value);
    toast.error('Not marked done', errorMessage(e));
  }
}
const recallOpen = ref(false);
async function recall(t: KitchenTicket) {
  try {
    await api.post(`/kitchen-tickets/${t.id}/reprint`);
    hidden.value.delete(t.id);
    seen.add(t.id);
    await screen.refetch();
    recallOpen.value = false;
  } catch (e) {
    toast.error('Not brought back', errorMessage(e));
  }
}

// Bump bars send number keys: 1 is the first (oldest) order on the screen.
function onKey(e: KeyboardEvent) {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
  const n = Number(e.key);
  if (n >= 1 && n <= 9 && open.value[n - 1]) bump(open.value[n - 1]!);
}
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey);
  clearInterval(clock);
  void audio?.close();
});
const fullscreen = () => void document.documentElement.requestFullscreen?.().catch(() => undefined);
</script>
<template>
  <div class="ks">
    <header class="ks__bar">
      <RouterLink to="/" class="ks__back" aria-label="Back to the app"><ArrowLeft /></RouterLink>
      <h1 class="ks__title">Kitchen screen<span v-if="names" class="ks__names"> · {{ names }}</span></h1>
      <span v-if="!online" class="ks__off" role="status">Offline: new orders appear when the connection returns</span>
      <span class="ks__count" role="status">{{ open.length }} to make</span>
      <UiButton size="sm" variant="ghost" :icon="RotateCcw" :disabled="!done.length" @click="recallOpen = true">Done ({{ done.length }})</UiButton>
      <UiButton size="sm" variant="ghost" icon-only :icon="sound ? Bell : BellOff" :label="sound ? 'Sound on' : 'Sound off'" @click="sound = !sound" />
      <UiButton size="sm" variant="ghost" icon-only :icon="Settings2" label="Stations on this screen" @click="picking = true" />
      <UiButton size="sm" variant="ghost" icon-only :icon="Maximize" label="Full screen" @click="fullscreen" />
    </header>

    <main class="ks__main">
      <UiEmptyState v-if="stations.data.value && !screenStations.length" title="No station shows on a screen" :description="session.can('printers.manage') ? 'Under Printers → Stations, switch on “Show on a kitchen screen” for a station.' : 'Ask a manager to set a station to show on a kitchen screen.'" />
      <UiEmptyState v-else-if="!chosen.length" title="Choose the stations for this screen" description="Use the settings button at the top." />
      <UiEmptyState v-else-if="screen.data.value && !open.length" :icon="Check" title="All caught up" description="New orders appear here by themselves." />
      <ol v-else class="ks__grid">
        <li v-for="(t, i) in open" :key="t.id" class="card" :class="[ageTone(t), { void: t.kind === 'void' }]" :data-ticket="t.label">
          <div class="card__head">
            <span class="card__n" aria-hidden="true">{{ i + 1 }}</span>
            <strong class="card__label">{{ t.label }}</strong>
            <span class="card__age tabular" :aria-label="`Waiting ${ageLabel(t)}`">{{ ageLabel(t) }}</span>
          </div>
          <p v-if="t.kind === 'void'" class="card__void">Stop making</p>
          <p v-if="(screen.data.value?.stations.length ?? 0) > 1" class="card__station">{{ t.stationName }}</p>
          <ul class="card__items">
            <li v-for="it in t.items" :key="it.key">
              <span class="card__qty tabular">{{ qty(it.quantity) }}</span>
              <span><strong>{{ it.name }}</strong><span v-if="it.options.length" class="card__opts">{{ it.options.join(', ') }}</span><em v-if="it.note" class="card__note">“{{ it.note }}”</em></span>
            </li>
          </ul>
          <button type="button" class="card__done" @click="bump(t)"><Check aria-hidden="true" /> {{ t.kind === 'void' ? 'Seen' : 'Done' }}</button>
        </li>
      </ol>
    </main>

    <UiModal v-model:open="picking" title="Stations on this screen" description="Orders of the stations ticked show here. Each screen keeps its own choice." size="sm">
      <div class="ui-stack">
        <UiCheckbox v-for="s in screenStations" :key="s.id" :model-value="chosen.includes(s.id)" :label="s.name" @update:model-value="(v) => toggle(s.id, v)" />
      </div>
      <template #footer><UiButton variant="primary" :disabled="!chosen.length" @click="picking = false">Done</UiButton></template>
    </UiModal>
    <UiModal v-model:open="recallOpen" title="Done in the last half hour" description="Bring one back if it was marked done by mistake." size="sm">
      <ul class="recall">
        <li v-for="t in done" :key="t.id">
          <span><strong>{{ t.label }}</strong> · {{ t.items.map((i) => `${qty(i.quantity)} ${i.name}`).join(', ') }}</span>
          <UiButton size="sm" @click="recall(t)">Bring back</UiButton>
        </li>
      </ul>
    </UiModal>
  </div>
</template>
<style scoped>
.ks { min-height: 100dvh; display: flex; flex-direction: column; background: var(--surface-sunken, var(--bg)); }
.ks__bar { display: flex; align-items: center; gap: var(--space-2) var(--space-3); padding: var(--space-3) var(--space-4); background: var(--surface); border-bottom: 1px solid var(--border); flex-wrap: wrap; }
.ks__back { display: inline-flex; color: var(--text-muted); }
.ks__back svg { width: 20px; height: 20px; }
.ks__title { font-size: var(--text-lg); margin: 0; margin-right: auto; }
.ks__names { color: var(--text-muted); font-weight: var(--weight-regular, 400); }
.ks__off { color: var(--warning-text); font-size: var(--text-sm); }
.ks__count { font-weight: 600; }
.ks__main { flex: 1; padding: var(--space-4); }
.ks__grid { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); align-items: start; }
.card { display: flex; flex-direction: column; background: var(--surface); border: 2px solid var(--border); border-radius: var(--radius-lg, 12px); overflow: hidden; }
.card.slow { border-color: var(--warning); }
.card.late { border-color: var(--danger); }
.card.void { background: color-mix(in srgb, var(--danger) 8%, var(--surface)); }
.card__head { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.card__n { display: inline-grid; place-items: center; width: 24px; height: 24px; border-radius: 999px; background: var(--surface-sunken, var(--bg)); font-size: var(--text-sm); font-weight: 600; }
.card__label { font-size: var(--text-lg); margin-right: auto; }
.card__age { font-weight: 600; }
.card.slow .card__age { color: var(--warning-text); }
.card.late .card__age { color: var(--danger-text); }
.card__void { margin: 0; padding: var(--space-2) var(--space-4) 0; color: var(--danger-text); font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em; }
.card__station { margin: 0; padding: var(--space-2) var(--space-4) 0; color: var(--text-muted); font-size: var(--text-sm); }
.card__items { list-style: none; margin: 0; padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-2); font-size: var(--text-lg); }
.card__items li { display: grid; grid-template-columns: 2.5ch 1fr; gap: var(--space-2); }
.card__qty { font-weight: 700; }
.card__opts { display: block; font-size: var(--text-sm); color: var(--text-muted); }
.card__note { display: block; font-size: var(--text-sm); color: var(--warning-text); }
.card__done { display: flex; align-items: center; justify-content: center; gap: var(--space-2); min-height: 56px; border: 0; border-top: 1px solid var(--border); background: var(--primary); color: var(--primary-contrast, #fff); font-size: var(--text-lg); font-weight: 600; cursor: pointer; }
.card__done svg { width: 22px; height: 22px; }
.card__done:active { filter: brightness(0.92); }
.recall { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.recall li { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
</style>
