<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute } from 'vue-router';
import { Check, Clock, Sparkles } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiFormField, UiModal, UiPageHeader, UiStatusBadge, UiTextarea, formatDate, formatMoney } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

interface Plan { id: string; code: string; name: string; description: string | null; isDefault: boolean; isAddon: boolean; trialDays: number; features: { code: string; name: string; moduleCode: string }[]; limits: Record<string, number | null>; prices: { currency: string; amount: string; interval: string }[] }
interface ModuleRow { id: string; code: string; name: string; description: string | null; status: string; isCore: boolean }
interface Data { entitlements: { features: Record<string, string>; subscriptions: { id: string; planCode: string; planName: string; status: string; currentPeriodEnd: string | null; trialEndsAt: string | null }[] }; catalog: Plan[]; modules: ModuleRow[]; events: { id: string; eventType: string; toStatus: string | null; planName: string; createdAt: string; note: string | null }[]; requests: { id: string; planId: string; status: string; createdAt: string }[] }

const route = useRoute();
const session = useSession();
const q = useApiQuery(['subscription'], () => api.get<{ data: Data }>('/subscription').then((r) => r.data));
const d = computed(() => q.data.value);
const highlight = computed(() => route.query.feature as string | undefined);
const live = (code: string) => d.value?.entitlements.subscriptions.find((s) => s.planCode === code && !['expired', 'cancelled'].includes(s.status));
const everHad = (code: string) => d.value?.entitlements.subscriptions.some((s) => s.planCode === code);
const pending = (planId: string) => d.value?.requests.some((r) => r.planId === planId && r.status === 'open');
const manage = computed(() => session.can('subscription.manage'));
const LIMITS: Record<string, [string, string]> = { 'users.max': ['user', 'users'], 'products.max': ['product', 'products'], 'locations.max': ['location', 'locations'] };
const limitLabel = (k: string, v: number | null) => `${v === null ? 'Unlimited' : v.toLocaleString()} ${(LIMITS[k] ?? [k, k])[v === 1 ? 0 : 1]}`;

// Plans (Free → Pro → Multi-branch) build on each other; add-ons, if an administrator offers any, go on top.
const tiers = computed(() => d.value?.catalog.filter((p) => !p.isAddon) ?? []);
const addons = computed(() => d.value?.catalog.filter((p) => p.isAddon) ?? []);
const below = (p: Plan) => { const i = tiers.value.indexOf(p); return i > 0 ? tiers.value[i - 1] : undefined; };
/** What a tier adds to the one below it ("Everything in Pro, plus …"). */
const shown = (p: Plan) => { const prev = below(p); return prev ? p.features.filter((f) => !prev.features.some((x) => x.code === f.code)) : p.features; };
/** A live plan that already gives every feature of this one (e.g. Business covers Pro). */
const coveredBy = (p: Plan) => {
  if (p.isDefault || live(p.code)) return undefined;
  return d.value?.catalog.find((o) => o.id !== p.id && live(o.code) && p.features.every((f) => o.features.some((x) => x.code === f.code)));
};
// Prices are shown in dollars with the riel price beside them; a plan priced only in riel shows riel.
const mainCurrency = (p: Plan) => p.prices.find((x) => x.currency !== 'KHR')?.currency ?? p.prices[0]?.currency;
const priceOf = (p: Plan, interval: string, currency = mainCurrency(p)) => p.prices.find((x) => x.interval === interval && x.currency === currency);
const monthly = (p: Plan) => priceOf(p, 'month');
const yearly = (p: Plan) => priceOf(p, 'year');
const riel = (p: Plan) => (mainCurrency(p) === 'KHR' ? [] : (['month', 'year'] as const).flatMap((i) => { const x = priceOf(p, i, 'KHR'); return x ? [`${formatMoney(x.amount, 'KHR')} a ${i}`] : []; }));
/** "2 months free" when paying a year costs ten months or less. */
const monthsFree = (p: Plan) => { const m = monthly(p); const y = yearly(p); return m && y ? Math.round(12 - Number(y.amount) / Number(m.amount)) : 0; };

const trial = useApiMutation((code: string) => api.post('/subscription/trials', { planCode: code }), {
  success: 'Trial started — the new modules are ready',
  invalidate: [['subscription']],
  onSuccess: () => session.loadContext(),
});
const requestOpen = ref<Plan | null>(null);
const note = ref('');
const request = useApiMutation(() => api.post('/subscription/requests', { planCode: requestOpen.value!.code, note: note.value || null }), {
  success: 'Request sent — we will activate it shortly',
  invalidate: [['subscription']],
  onSuccess: () => { requestOpen.value = null; note.value = ''; },
});
</script>
<template>
  <div class="page">
    <UiPageHeader title="Subscription & modules" description="Add modules as you grow. Your existing data stays exactly where it is — no migration, ever." />
    <template v-if="d">
      <UiAlert v-if="highlight && session.feature(highlight) !== 'full'" tone="info" title="This feature is part of a paid module" class="mb">Start a free trial or request activation below.</UiAlert>
      <section class="current">
        <div v-for="s in d.entitlements.subscriptions.filter((x) => x.status !== 'expired')" :key="s.id" class="ui-card current__item">
          <span class="current__name">{{ s.planName }}</span>
          <UiStatusBadge :status="s.status" />
          <span v-if="s.trialEndsAt && s.status === 'trial'" class="muted"><Clock class="i" /> Trial ends {{ formatDate(s.trialEndsAt, session.timezone) }}</span>
          <span v-else-if="s.currentPeriodEnd" class="muted">Renews {{ formatDate(s.currentPeriodEnd, session.timezone) }}</span>
        </div>
      </section>
      <template v-for="group in [{ key: 'tiers', title: '', plans: tiers }, { key: 'addons', title: 'Add-ons', plans: addons }]" :key="group.key">
        <h2 v-if="group.title && group.plans.length" class="group-title">{{ group.title }}<span class="muted"> — add to any plan</span></h2>
        <div v-if="group.plans.length" class="plans">
        <article v-for="p in group.plans" :key="p.id" class="ui-card plan" :class="{ active: live(p.code) || coveredBy(p), featured: p.features.some((f) => f.code === highlight) }">
          <header>
            <h3>{{ p.name }}</h3>
            <p class="muted">{{ p.description }}</p>
          </header>
          <div class="plan__price">
            <template v-if="p.isDefault"><strong>Free</strong><span class="muted">forever</span></template>
            <template v-else-if="p.prices[0]"><strong>{{ formatMoney((monthly(p) ?? yearly(p) ?? p.prices[0]).amount, mainCurrency(p)) }}</strong><span class="muted">/ {{ monthly(p) ? 'month' : (yearly(p) ?? p.prices[0]).interval }}</span></template>
          </div>
          <p v-if="riel(p).length" class="plan__riel">{{ riel(p).join(' · ') }}</p>
          <p v-if="monthly(p) && yearly(p)" class="plan__yearly muted">or {{ formatMoney(yearly(p)!.amount, yearly(p)!.currency) }} a year<template v-if="monthsFree(p) > 0"> — {{ monthsFree(p) }} months free</template></p>
          <ul class="plan__features">
            <li v-if="below(p)" class="plan__base">Everything in {{ below(p)!.name }}, plus:</li>
            <li v-for="f in shown(p)" :key="f.code" :class="{ hl: f.code === highlight }"><Check />{{ f.name }}</li>
            <li v-for="(v, k) in p.limits" :key="k" class="muted"><Check />{{ limitLabel(String(k), v) }}</li>
          </ul>
          <footer>
            <UiButton v-if="live(p.code)" block disabled :icon="Check">Active</UiButton>
            <UiButton v-else-if="coveredBy(p)" block disabled :icon="Check">Included in {{ coveredBy(p)!.name }}</UiButton>
            <template v-else-if="manage">
              <UiButton v-if="p.trialDays && !everHad(p.code)" variant="primary" block :icon="Sparkles" :loading="trial.isPending.value" @click="trial.mutate(p.code)">Start {{ p.trialDays }}-day free trial</UiButton>
              <UiButton v-if="pending(p.id)" block disabled>Activation requested</UiButton>
              <UiButton v-else block @click="requestOpen = p">{{ everHad(p.code) ? 'Reactivate' : 'Request activation' }}</UiButton>
            </template>
            <p v-else class="muted center">Ask your business owner to upgrade.</p>
          </footer>
        </article>
        </div>
      </template>
      <UiCard title="Coming soon" description="Modules on our roadmap. They'll plug into your existing data when released." class="mt">
        <div class="soon">
          <div v-for="m in d.modules.filter((x) => x.status === 'coming_soon')" :key="m.id" class="soon__item"><strong>{{ m.name }}</strong><span class="muted">{{ m.description }}</span></div>
        </div>
      </UiCard>
      <UiCard v-if="d.events.length" title="Subscription history" class="mt" flush>
        <ul class="history">
          <li v-for="e in d.events" :key="e.id"><span class="cell-title">{{ e.planName }}</span><span>{{ e.eventType.replace(/_/g, ' ') }}<template v-if="e.toStatus"> → <UiStatusBadge :status="e.toStatus" /></template></span><span class="muted">{{ formatDate(e.createdAt, session.timezone) }}</span></li>
        </ul>
      </UiCard>
    </template>
    <UiModal :open="!!requestOpen" :title="`Activate ${requestOpen?.name}`" description="Billing is handled by our team while online payments are being set up. We'll confirm by email." size="sm" @update:open="(v) => !v && (requestOpen = null)">
      <UiFormField label="Message (optional)"><template #default="{ id }"><UiTextarea :id="id" v-model="note" :rows="3" placeholder="Preferred billing period, invoice details…" /></template></UiFormField>
      <template #footer><UiButton @click="requestOpen = null">Cancel</UiButton><UiButton variant="primary" :loading="request.isPending.value" @click="request.mutate(undefined)">Send request</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.mt { margin-top: var(--space-6); }
.current { display: flex; flex-wrap: wrap; gap: var(--space-3); margin-bottom: var(--space-6); }
.current__item { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); }
.current__name { font-weight: var(--weight-semibold); }
.i { display: inline; width: 13px; height: 13px; vertical-align: -2px; }
.plans { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: var(--density-gap); }
.plan { padding: var(--space-6); display: flex; flex-direction: column; gap: var(--space-4); transition: transform var(--duration-normal) var(--ease-out), box-shadow var(--duration-normal); }
.plan:hover { transform: translateY(-2px); box-shadow: var(--shadow-md); }
.plan.active { border-color: var(--success); }
.plan.featured { border-color: var(--primary); box-shadow: 0 0 0 3px var(--focus-ring), var(--shadow-md); }
.plan h3 { font-size: var(--text-lg); }
.plan__price { display: flex; align-items: baseline; gap: 6px; }
.plan__price strong { font-size: var(--text-3xl); letter-spacing: -0.03em; }
.plan__riel { margin: calc(var(--space-3) * -1) 0 0; font-weight: var(--weight-semibold); }
.plan__yearly { margin: calc(var(--space-3) * -1) 0 0; font-size: var(--text-sm); }
.plan__base { font-weight: var(--weight-semibold); }
.group-title { font-size: var(--text-lg); margin: var(--space-6) 0 var(--space-3); }
.plan__features { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; flex: 1; }
.plan__features li { display: flex; gap: var(--space-2); align-items: flex-start; }
.plan__features li.hl { font-weight: var(--weight-semibold); color: var(--primary-text); }
.plan__features svg { width: 16px; height: 16px; color: var(--success); flex-shrink: 0; margin-top: 2px; }
.plan footer { display: flex; flex-direction: column; gap: var(--space-2); }
.center { text-align: center; }
.soon { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: var(--space-4); }
.soon__item { display: flex; flex-direction: column; gap: 2px; padding: var(--space-3); border-radius: var(--radius-md); background: var(--surface-sunken); font-size: var(--text-sm); }
.history { list-style: none; margin: 0; padding: 0; }
.history li { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr) auto; gap: var(--space-3); align-items: center; padding: 10px var(--space-5); border-bottom: 1px solid var(--border); text-transform: capitalize; }
</style>
