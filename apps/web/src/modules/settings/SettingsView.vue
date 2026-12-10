<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { Plus, Trash2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCurrencyInput, UiDataTable, UiDatePicker, UiFormField, UiModal, UiPageHeader, UiSelect, UiStatusBadge, UiSwitch, UiTabs, UiTextInput, UiTextarea, UiThemeSwitcher, formatDate, useConfirm } from '@bms/ui';
import { DEFAULT_THEME, themeWarnings, type ThemeConfig } from '@bms/design-tokens';
import { CURRENCIES } from '@bms/shared';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import { colorMode, themeConfig } from '@/app/theme';
import { NAVIGATION } from '@/app/navigation';
import type { Location } from '@/app/types';

const session = useSession();
const confirm = useConfirm();
const canManage = computed(() => session.can('settings.manage'));
const tab = ref('business');
const tabs = [
  { key: 'business', label: 'Business' },
  { key: 'branding', label: 'Branding' },
  { key: 'locations', label: 'Locations' },
  { key: 'sales', label: 'Inventory & POS' },
  { key: 'menu', label: 'Menu' },
  { key: 'rates', label: 'Exchange rates' },
];

interface Profile { organization: { name: string; legalName: string | null; taxId: string | null; phone: string | null; email: string | null; address: string | null; timezone: string; baseCurrency: string }; settings: { allowNegativeStock: boolean; lowStockNotifications: boolean; receiptHeader: string | null; receiptFooter: string | null; hiddenMenus?: string[]; theme: ThemeConfig } }
const profile = useApiQuery(['organization'], () => api.get<{ data: Profile }>('/organization').then((r) => r.data));
const biz = reactive({ name: '', legalName: '', taxId: '', phone: '', email: '', address: '', timezone: 'Asia/Phnom_Penh' });
const pos = reactive({ allowNegativeStock: false, lowStockNotifications: true, receiptHeader: '', receiptFooter: '' });
const theme = reactive<ThemeConfig>({ ...DEFAULT_THEME });
// Menu: the business turns off sidebar items it doesn't use, for everyone. Pages still open from links.
const hiddenMenus = ref<string[]>([]);
const setMenuShown = (to: string, shown: boolean) => {
  hiddenMenus.value = shown ? hiddenMenus.value.filter((x) => x !== to) : [...hiddenMenus.value, to];
};
const menuNote = (feature?: string) => (feature && session.feature(feature) === 'none' ? 'Not in your plan yet: shows with a lock' : undefined);
watch(profile.data, (p) => {
  if (!p) return;
  Object.assign(biz, Object.fromEntries(Object.keys(biz).map((k) => [k, (p.organization as Record<string, unknown>)[k] ?? ''])));
  Object.assign(pos, { allowNegativeStock: p.settings.allowNegativeStock, lowStockNotifications: p.settings.lowStockNotifications, receiptHeader: p.settings.receiptHeader ?? '', receiptFooter: p.settings.receiptFooter ?? '' });
  Object.assign(theme, p.settings.theme ?? DEFAULT_THEME);
  hiddenMenus.value = [...(p.settings.hiddenMenus ?? [])];
}, { immediate: true });

const saveBiz = useApiMutation(() => api.patch('/organization', { ...biz, email: biz.email || null }), { success: 'Business profile saved', invalidate: [['organization']], onSuccess: () => session.loadContext() });
const saveMenu = useApiMutation(() => api.patch('/organization/settings', { hiddenMenus: hiddenMenus.value }), { success: 'Menu saved for everyone in the business', invalidate: [['organization']], onSuccess: () => session.loadContext() });
const saveTheme = useApiMutation(() => api.put('/organization/theme', theme), { success: 'Branding saved for everyone in the business', invalidate: [['organization']], onSuccess: () => session.loadContext() });
// Live preview: apply while editing, revert if the page is left unsaved.
watch(theme, (t) => (themeConfig.value = { ...t }), { deep: true });
const warnings = computed(() => themeWarnings(theme));
onBeforeUnmount(() => (themeConfig.value = session.context?.theme ?? DEFAULT_THEME));
const savePos = useApiMutation(async () => {
  const before = profile.data.value?.settings.allowNegativeStock;
  if (pos.allowNegativeStock && !before) {
    const r = await confirm({ title: 'Allow selling without stock?', message: 'Cashiers will be able to sell more than the recorded quantity, and stock can go negative. This change is recorded in the audit log.', confirmLabel: 'Allow', tone: 'danger' });
    if (!r.confirmed) throw new Error('Cancelled');
  }
  return api.patch('/organization/settings', { ...pos, ...(session.can('stock.settings') ? {} : { allowNegativeStock: undefined }) });
}, { success: 'Settings saved', invalidate: [['organization']], onSuccess: () => session.loadContext(), silentError: false });

const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));
const locOpen = ref(false);
const locEditing = ref<Location | null>(null);
const loc = reactive({ name: '', code: '', type: 'store' as 'store' | 'warehouse', address: '', active: true });
function editLoc(l?: Location) {
  locEditing.value = l ?? null;
  Object.assign(loc, l ? { ...l, address: l.address ?? '' } : { name: '', code: '', type: 'store', address: '', active: true });
  locOpen.value = true;
}
const saveLoc = useApiMutation(() => (locEditing.value ? api.patch(`/locations/${locEditing.value.id}`, loc) : api.post('/locations', loc)), { success: 'Location saved', invalidate: [['locations']], onSuccess: () => (locOpen.value = false) });

interface Rate { id: string; fromCurrency: string; toCurrency: string; rate: string; rateDate: string }
const rates = useApiQuery(['exchange-rates'], () => api.get<{ data: Rate[] }>('/exchange-rates').then((r) => r.data));
const rate = reactive({ fromCurrency: 'USD', toCurrency: session.currency === 'USD' ? 'KHR' : session.currency, rate: '', rateDate: new Intl.DateTimeFormat('en-CA', { timeZone: session.timezone }).format(new Date()) });
const saveRate = useApiMutation(() => api.post('/exchange-rates', rate), { success: 'Exchange rate saved', invalidate: [['exchange-rates']], onSuccess: () => (rate.rate = '') });
// Base currency: switchable until trading starts; existing prices and limits convert at the rate given.
const CURRENCY_STRENGTH = ['USD', 'KHR', 'VND'];
const ccyOpen = ref(false);
const ccy = reactive({ to: '', rate: '' });
interface CurrencyPreview { from: string; to: string; allowed: boolean; reason: string | null; needsRate: boolean; converts: { products: number; approvalLimits: number; customerCreditLimits: number; openingBalanceLines: number } }
const ccyPreview = useApiQuery(computed(() => ['organization', 'currency-preview', ccy.to]), () => api.get<{ data: CurrencyPreview }>('/organization/base-currency/preview', { currency: ccy.to }).then((r) => r.data), { enabled: () => ccyOpen.value && !!ccy.to });
/** Quote the rate the way people say it: 1 of the stronger currency = n of the other ("1 USD = 4,100 KHR"). */
const ratePair = computed(() => {
  const pair = [session.currency, ccy.to].sort((a, b) => CURRENCY_STRENGTH.indexOf(a) - CURRENCY_STRENGTH.indexOf(b));
  return { fromCurrency: pair[0]!, toCurrency: pair[1]! };
});
const convertList = computed(() => {
  const c = ccyPreview.data.value?.converts;
  if (!c) return [];
  return [[c.products, 'product price'], [c.approvalLimits, 'set of approval limits'], [c.customerCreditLimits, 'customer credit limit'], [c.openingBalanceLines, 'opening-balance draft line']]
    .filter(([n]) => (n as number) > 0).map(([n, label]) => `${n} ${label}${n === 1 ? '' : label === 'set of approval limits' ? '' : 's'}`);
});
function openCurrency() {
  ccy.to = Object.keys(CURRENCIES).find((c) => c !== session.currency) ?? '';
  ccy.rate = '';
  ccyOpen.value = true;
}
watch([() => ccy.to, ccyOpen], async () => {
  if (!ccyOpen.value || !ccy.to) return;
  const r = await api.get<{ data: { rate: string | null } }>('/exchange-rates/current', { from: ratePair.value.fromCurrency, to: ratePair.value.toCurrency }).catch(() => null);
  ccy.rate = r?.data.rate ? String(Number(r.data.rate)) : '';
});
const changeCurrency = useApiMutation(
  () => api.post('/organization/base-currency', { currency: ccy.to, ...(ccyPreview.data.value?.needsRate ? { rate: { ...ratePair.value, rate: ccy.rate } } : {}) }),
  { success: () => `Base currency is now ${ccy.to}`, invalidate: [[]], onSuccess: () => { ccyOpen.value = false; void session.loadContext(); } },
);
const deleteRate = useApiMutation((id: string) => api.delete(`/exchange-rates/${id}`), { success: 'Rate removed', invalidate: [['exchange-rates']] });
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Settings" description="Your business profile, branding and operating preferences." />
    <UiTabs v-model="tab" :tabs="tabs" class="mb" />

    <UiCard v-if="tab === 'business'" title="Business profile" description="Shown on receipts and documents.">
      <form class="ui-stack" @submit.prevent="saveBiz.mutate(undefined)">
        <div class="form-grid">
          <UiFormField label="Trading name" required><template #default="{ id }"><UiTextInput :id="id" v-model="biz.name" :disabled="!canManage" /></template></UiFormField>
          <UiFormField label="Legal name"><template #default="{ id }"><UiTextInput :id="id" v-model="biz.legalName" :disabled="!canManage" /></template></UiFormField>
          <UiFormField label="Tax ID (VATTIN)"><template #default="{ id }"><UiTextInput :id="id" v-model="biz.taxId" :disabled="!canManage" /></template></UiFormField>
          <UiFormField label="Phone"><template #default="{ id }"><UiTextInput :id="id" v-model="biz.phone" :disabled="!canManage" /></template></UiFormField>
          <UiFormField label="Email"><template #default="{ id }"><UiTextInput :id="id" v-model="biz.email" type="email" :disabled="!canManage" /></template></UiFormField>
          <UiFormField label="Base currency" hint="Can change until the first sale or stock movement"><template #default="{ id }"><div class="inline"><UiTextInput :id="id" :model-value="profile.data.value?.organization.baseCurrency" disabled /><UiButton v-if="canManage" type="button" @click="openCurrency">Change</UiButton></div></template></UiFormField>
          <UiFormField label="Address" class="span-2"><template #default="{ id }"><UiTextarea :id="id" v-model="biz.address" :rows="2" :disabled="!canManage" /></template></UiFormField>
        </div>
        <div v-if="canManage" class="actions"><UiButton type="submit" variant="primary" :loading="saveBiz.isPending.value">Save profile</UiButton></div>
      </form>
    </UiCard>

    <div v-else-if="tab === 'branding'" class="ui-stack">
      <UiCard title="Your appearance" description="Saved to your account on this business.">
        <UiThemeSwitcher v-model="colorMode" @update:model-value="(m) => api.patch('/me/preferences', { colorMode: m })" />
      </UiCard>
      <UiCard title="Business branding" description="Applies to everyone in this business. Colors are adjusted automatically to stay readable.">
        <div class="ui-stack">
          <div class="form-grid">
            <UiFormField label="Primary color">
              <template #default="{ id }"><div class="color"><input :id="id" v-model="theme.primary" type="color" :disabled="!canManage" /><UiTextInput v-model="theme.primary" class="mono" :disabled="!canManage" /></div></template>
            </UiFormField>
            <UiFormField label="Accent color">
              <template #default="{ id }"><div class="color"><input :id="id" v-model="theme.accent" type="color" :disabled="!canManage" /><UiTextInput v-model="theme.accent" class="mono" :disabled="!canManage" /></div></template>
            </UiFormField>
            <UiFormField label="Neutral tone"><template #default="{ id }"><UiSelect :id="id" v-model="theme.neutral" :disabled="!canManage" :options="[{ value: 'slate', label: 'Slate (cool)' }, { value: 'zinc', label: 'Zinc' }, { value: 'gray', label: 'Gray' }, { value: 'stone', label: 'Stone (warm)' }]" /></template></UiFormField>
            <UiFormField label="Corners"><template #default="{ id }"><UiSelect :id="id" v-model="theme.radius" :disabled="!canManage" :options="[{ value: 'sharp', label: 'Sharp' }, { value: 'default', label: 'Default' }, { value: 'round', label: 'Round' }]" /></template></UiFormField>
            <UiFormField label="Density"><template #default="{ id }"><UiSelect :id="id" v-model="theme.density" :disabled="!canManage" :options="[{ value: 'comfortable', label: 'Comfortable' }, { value: 'compact', label: 'Compact' }]" /></template></UiFormField>
          </div>
          <UiAlert v-for="w in warnings" :key="w" tone="warning">{{ w }}</UiAlert>
          <div class="preview">
            <UiButton variant="primary">Primary action</UiButton><UiButton>Secondary</UiButton><UiButton variant="soft">Soft</UiButton>
            <UiStatusBadge status="completed" /><UiStatusBadge status="pending" /><a href="#" @click.prevent>A link</a>
          </div>
          <div v-if="canManage" class="actions">
            <UiButton @click="Object.assign(theme, DEFAULT_THEME)">Reset to default</UiButton>
            <UiButton variant="primary" :loading="saveTheme.isPending.value" @click="saveTheme.mutate(undefined)">Save branding</UiButton>
          </div>
        </div>
      </UiCard>
    </div>

    <UiCard v-else-if="tab === 'locations'" title="Locations" description="Stores and warehouses that hold stock." flush>
      <template #actions><UiButton v-if="session.can('locations.manage')" size="sm" :icon="Plus" @click="editLoc()">Add location</UiButton></template>
      <UiDataTable :columns="[{ key: 'name', label: 'Name' }, { key: 'type', label: 'Type' }, { key: 'status', label: 'Status' }]" :rows="locations.data.value" :clickable="session.can('locations.manage')" @row-click="editLoc">
        <template #cell-name="{ row }"><span class="cell-title">{{ row.name }}</span> <span class="cell-sub mono">{{ row.code }}</span><span v-if="row.isDefault" class="cell-sub"> · default</span></template>
        <template #cell-type="{ row }">{{ row.type === 'store' ? 'Store' : 'Warehouse' }}</template>
        <template #cell-status="{ row }"><UiStatusBadge :status="row.active ? 'active' : 'inactive'" /></template>
      </UiDataTable>
    </UiCard>

    <UiCard v-else-if="tab === 'sales'" title="Inventory & point of sale">
      <form class="ui-stack" @submit.prevent="savePos.mutate(undefined)">
        <UiSwitch v-model="pos.allowNegativeStock" :disabled="!session.can('stock.settings')" label="Allow selling without stock" description="Off by default. When on, sales can take stock below zero. Requires the stock settings permission." />
        <UiSwitch v-model="pos.lowStockNotifications" :disabled="!canManage" label="Low-stock notifications" description="Notify when a product falls to its minimum stock." />
        <UiFormField label="Receipt header" hint="e.g. opening hours or a greeting"><template #default="{ id }"><UiTextarea :id="id" v-model="pos.receiptHeader" :rows="2" :disabled="!canManage" /></template></UiFormField>
        <UiFormField label="Receipt footer"><template #default="{ id }"><UiTextarea :id="id" v-model="pos.receiptFooter" :rows="2" :disabled="!canManage" placeholder="Thank you for your purchase!" /></template></UiFormField>
        <div class="actions"><UiButton type="submit" variant="primary" :loading="savePos.isPending.value">Save</UiButton></div>
      </form>
    </UiCard>

    <UiCard v-else-if="tab === 'menu'" title="Menu" description="Turn off what your business doesn't use, so the sidebar shows only what matters. Applies to everyone; people still see only what their role allows, and pages stay reachable from links.">
      <form class="ui-stack" @submit.prevent="saveMenu.mutate(undefined)">
        <section v-for="(s, n) in NAVIGATION" :key="n" class="menu-group">
          <h3 class="menu-group__title">{{ s.label ?? 'General' }}</h3>
          <div class="menu-grid">
            <UiSwitch
              v-for="i in s.items"
              :key="i.to"
              :model-value="i.alwaysShown || !hiddenMenus.includes(i.to)"
              :disabled="!canManage || i.alwaysShown"
              :label="i.label"
              :description="i.alwaysShown ? 'Always shown' : menuNote(i.feature)"
              @update:model-value="(v: boolean) => setMenuShown(i.to, v)"
            />
          </div>
        </section>
        <div v-if="canManage" class="actions">
          <UiButton type="button" :disabled="!hiddenMenus.length" @click="hiddenMenus = []">Show everything</UiButton>
          <UiButton type="submit" variant="primary" :loading="saveMenu.isPending.value">Save menu</UiButton>
        </div>
      </form>
    </UiCard>

    <div v-else class="ui-stack">
      <UiCard v-if="canManage" title="Set an exchange rate" description="Used to accept foreign-currency cash at the POS and to convert foreign-currency documents.">
        <form class="rate-form" @submit.prevent="saveRate.mutate(undefined)">
          <UiFormField label="1 unit of"><template #default="{ id }"><UiSelect :id="id" v-model="rate.fromCurrency" :options="['USD', 'KHR', 'VND'].map((c) => ({ value: c, label: c }))" /></template></UiFormField>
          <UiFormField label="equals"><template #default="{ id }"><UiCurrencyInput :id="id" v-model="rate.rate" :currency="rate.toCurrency" /></template></UiFormField>
          <UiFormField label="Effective from"><template #default="{ id }"><UiDatePicker :id="id" v-model="rate.rateDate" /></template></UiFormField>
          <UiButton type="submit" variant="primary" :disabled="!rate.rate" :loading="saveRate.isPending.value">Save rate</UiButton>
        </form>
      </UiCard>
      <UiCard title="Rate history" flush>
        <UiDataTable :columns="[{ key: 'pair', label: 'Pair' }, { key: 'rate', label: 'Rate', align: 'right' }, { key: 'rateDate', label: 'Effective' }, { key: 'x', label: '', width: '60px' }]" :rows="rates.data.value" empty-title="No exchange rates yet">
          <template #cell-pair="{ row }">{{ row.fromCurrency }} → {{ row.toCurrency }}</template>
          <template #cell-rate="{ row }">{{ Number(row.rate).toLocaleString() }}</template>
          <template #cell-rateDate="{ row }">{{ formatDate(row.rateDate) }}</template>
          <template #cell-x="{ row }"><UiButton v-if="canManage" variant="ghost" size="sm" icon-only :icon="Trash2" label="Delete" @click="deleteRate.mutate(row.id)" /></template>
        </UiDataTable>
      </UiCard>
    </div>

    <UiModal v-model:open="locOpen" :title="locEditing ? 'Edit location' : 'Add location'" size="sm">
      <form id="loc-form" class="ui-stack" @submit.prevent="saveLoc.mutate(undefined)">
        <div class="form-grid">
          <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="loc.name" autofocus /></template></UiFormField>
          <UiFormField label="Code" required><template #default="{ id }"><UiTextInput :id="id" v-model="loc.code" class="mono" /></template></UiFormField>
        </div>
        <UiFormField label="Type"><template #default="{ id }"><UiSelect :id="id" v-model="loc.type" :options="[{ value: 'store', label: 'Store' }, { value: 'warehouse', label: 'Warehouse' }]" /></template></UiFormField>
        <UiFormField label="Address"><template #default="{ id }"><UiTextarea :id="id" v-model="loc.address" :rows="2" /></template></UiFormField>
        <UiSwitch v-if="locEditing && !locEditing.isDefault" v-model="loc.active" label="Active" />
      </form>
      <template #footer><UiButton @click="locOpen = false">Cancel</UiButton><UiButton variant="primary" type="submit" form="loc-form" :loading="saveLoc.isPending.value">Save</UiButton></template>
    </UiModal>
    <UiModal v-model:open="ccyOpen" title="Change base currency" description="Every amount in the books is kept in this currency. Existing prices and limits are converted at the rate below." size="sm">
      <div class="ui-stack">
        <UiFormField label="New base currency"><template #default="{ id }"><UiSelect :id="id" v-model="ccy.to" :options="Object.values(CURRENCIES).filter((c) => c.code !== session.currency).map((c) => ({ value: c.code, label: `${c.code} — ${c.name}` }))" /></template></UiFormField>
        <UiAlert v-if="ccyPreview.data.value && !ccyPreview.data.value.allowed" tone="warning" title="Can't change now">{{ ccyPreview.data.value.reason }}</UiAlert>
        <template v-else-if="ccyPreview.data.value?.needsRate">
          <UiFormField :label="`Exchange rate: 1 ${ratePair.fromCurrency} =`" :hint="`How many ${ratePair.toCurrency} one ${ratePair.fromCurrency} is worth. Also saved as today's rate for the POS.`" required><template #default="{ id }"><UiCurrencyInput :id="id" v-model="ccy.rate" :currency="ratePair.toCurrency" /></template></UiFormField>
          <p class="muted">Will convert: {{ convertList.join(', ') }}.</p>
        </template>
        <p v-else-if="ccyPreview.data.value" class="muted">Nothing is priced yet, so nothing needs converting.</p>
      </div>
      <template #footer><UiButton @click="ccyOpen = false">Cancel</UiButton><UiButton variant="primary" :disabled="!ccyPreview.data.value?.allowed || (ccyPreview.data.value.needsRate && !(Number(ccy.rate) > 0))" :loading="changeCurrency.isPending.value" @click="changeCurrency.mutate(undefined)">Change to {{ ccy.to }}</UiButton></template>
    </UiModal>
  </div>
</template>
<style scoped>
.mb { margin-bottom: var(--space-5); }
.actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
.inline { display: flex; gap: var(--space-2); align-items: center; }
.inline > :first-child { flex: 1; min-width: 0; }
.color { display: flex; gap: var(--space-2); align-items: center; }
.color input[type='color'] { width: 44px; height: var(--control-h); padding: 3px; border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--surface); cursor: pointer; }
.preview { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); padding: var(--space-5); border-radius: var(--radius-lg); background: var(--surface-sunken); border: 1px solid var(--border); }
.menu-group + .menu-group { padding-top: var(--space-4); border-top: 1px solid var(--border); }
.menu-group__title { margin: 0 0 var(--space-3); font-size: var(--text-xs); font-weight: var(--weight-semibold); color: var(--text-subtle); text-transform: uppercase; letter-spacing: 0.05em; }
.menu-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3) var(--space-5); }
@media (max-width: 720px) { .menu-grid { grid-template-columns: minmax(0, 1fr); } }
.rate-form { display: grid; grid-template-columns: 120px minmax(0, 1fr) 180px auto; gap: var(--space-3); align-items: end; }
@media (max-width: 720px) { .rate-form { grid-template-columns: minmax(0, 1fr); } }
</style>
