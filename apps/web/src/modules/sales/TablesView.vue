<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Plus, Rows3, Utensils } from 'lucide-vue-next';
import { UiButton, UiCard, UiDecimalInput, UiEmptyState, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiSelect, UiSkeleton, UiSwitch, UiTabs, UiTextInput, formatDateTime, formatMoney, formatQuantity, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { CancelledBill, DiningTable, Location } from '@/app/types';
import FloorPlanEditor, { type Placement } from './tables/FloorPlanEditor.vue';

/** Tables and open bills (Pro): the tables of each store by area, their floor plan, service charge and tips, and bills cancelled without payment. */
const session = useSession();
const confirm = useConfirm();
const tab = ref<'tables' | 'floor' | 'charges' | 'cancelled'>('tables');

const locations = useApiQuery(['locations'], () => api.get<{ data: Location[] }>('/locations').then((r) => r.data));
const stores = computed(() => (locations.data.value ?? []).filter((l) => l.active && l.type === 'store'));
const locationId = ref<string | null>(null);
watch(stores, (s) => !locationId.value && s.length && (locationId.value = (s.find((l) => l.isDefault) ?? s[0])!.id), { immediate: true });
const tables = useApiQuery(computed(() => ['tables', locationId.value]), () => api.get<{ data: { tables: DiningTable[] } }>('/tables', locationId.value ? { locationId: locationId.value } : {}).then((r) => r.data.tables));
const areas = computed(() => {
  const m = new Map<string, DiningTable[]>();
  for (const t of tables.data.value ?? []) m.set(t.area, [...(m.get(t.area) ?? []), t]);
  return [...m].map(([area, list]) => ({ area, list }));
});
const areaNames = computed(() => areas.value.map((a) => a.area).filter(Boolean));

// Add many: "1 to 12 in Inside".
const bulkOpen = ref(false);
const bulk = reactive({ area: '', prefix: '', from: '1', to: '10' });
function openBulk() {
  const last = areas.value.at(-1);
  Object.assign(bulk, { area: last?.area ?? '', prefix: '', from: '1', to: '10' });
  bulkOpen.value = true;
}
const addBulk = useApiMutation(
  () => api.post<{ data: { added: number; skipped: number } }>('/tables/bulk', { locationId: locationId.value, area: bulk.area.trim() || null, prefix: bulk.prefix.trim(), from: Number(bulk.from || 0), to: Number(bulk.to || 0) }),
  {
    success: (r) => `${r.data.added} table${r.data.added === 1 ? '' : 's'} added${r.data.skipped ? ` (${r.data.skipped} already there)` : ''}`,
    invalidate: [['tables']],
    onSuccess: () => (bulkOpen.value = false),
  },
);
const bulkErrors = computed(() => fieldErrors(addBulk.error.value));
const bulkPreview = computed(() => {
  const from = Number(bulk.from || 0);
  const to = Number(bulk.to || 0);
  return to >= from ? `${bulk.prefix}${from}${to > from ? ` to ${bulk.prefix}${to}` : ''}` : '';
});

// One table: add or change.
const editOpen = ref(false);
const editing = ref<DiningTable | null>(null);
const form = reactive({ name: '', area: '', active: true, shape: 'square' as 'square' | 'round', seats: '' });
function edit(t?: DiningTable) {
  editing.value = t ?? null;
  Object.assign(form, { name: t?.name ?? '', area: t?.area ?? areas.value.at(-1)?.area ?? '', active: t?.active ?? true, shape: t?.shape ?? 'square', seats: t?.seats ? String(t.seats) : '' });
  editOpen.value = true;
}
const save = useApiMutation(
  () => {
    const body = { locationId: locationId.value, name: form.name.trim(), area: form.area.trim() || null, active: form.active, shape: form.shape, seats: Number(form.seats) > 0 ? Number(form.seats) : null };
    return editing.value ? api.put(`/tables/${editing.value.id}`, body) : api.post('/tables', body);
  },
  { success: 'Table saved', invalidate: [['tables']], onSuccess: () => (editOpen.value = false) },
);
const errors = computed(() => fieldErrors(save.error.value));
const remove = useApiMutation((id: string) => api.delete(`/tables/${id}`), { success: 'Table deleted', invalidate: [['tables']], onSuccess: () => (editOpen.value = false) });
async function askRemove() {
  const t = editing.value!;
  const r = await confirm({ title: `Delete table ${t.name}?`, message: 'Old bills keep its name.', confirmLabel: 'Delete', tone: 'danger' });
  if (r.confirmed) remove.mutate(t.id);
}

// Cancelled bills.
const pageSize = ref(25);
const cancelled = useApiQuery(computed(() => ['open-orders', 'cancelled', pageSize.value]), () => api.get<{ data: CancelledBill[]; meta: { total: number } }>('/open-orders/cancelled', { pageSize: pageSize.value }), {
  enabled: () => tab.value === 'cancelled',
  keepPrevious: true,
});
// Floor plan: one area at a time.
const floorArea = ref<string | null>(null);
watch(areas, (a) => (floorArea.value === null || !a.some((x) => x.area === floorArea.value)) && (floorArea.value = a[0]?.area ?? null), { immediate: true });
const floorTables = computed(() => areas.value.find((a) => a.area === floorArea.value)?.list ?? []);
const saveLayout = useApiMutation((tables: Placement[]) => api.put('/tables/layout', { tables }), { success: 'Floor plan saved', invalidate: [['tables']] });

// Service charge and tips.
const charges = reactive({ serviceChargePercent: '', serviceChargeScope: 'bills' as 'bills' | 'all', tipsEnabled: false });
watch(() => session.context?.settings, (st) => st && Object.assign(charges, { serviceChargePercent: Number(st.serviceChargePercent ?? 0) ? String(Number(st.serviceChargePercent)) : '', serviceChargeScope: st.serviceChargeScope ?? 'bills', tipsEnabled: !!st.tipsEnabled }), { immediate: true });
const saveCharges = useApiMutation(() => api.patch('/organization/settings', { serviceChargePercent: charges.serviceChargePercent || '0', serviceChargeScope: charges.serviceChargeScope, tipsEnabled: charges.tipsEnabled }), {
  success: 'Service charge and tips saved', invalidate: [['organization']], onSuccess: () => session.loadContext(),
});
const chargeErrors = computed(() => fieldErrors(saveCharges.error.value));
const scopeOptions = [{ value: 'bills', label: 'Bills kept on a table or a name' }, { value: 'all', label: 'Every sale' }];

const tabs = computed(() => [{ key: 'tables', label: 'Tables' }, { key: 'floor', label: 'Floor plan' }, { key: 'charges', label: 'Service charge & tips' }, { key: 'cancelled', label: 'Cancelled bills' }]);
</script>
<template>
  <div class="page" :class="{ 'page--narrow': tab !== 'floor' }">
    <UiPageHeader title="Tables" description="Tables at the till, grouped by area. A bill can be kept open on a table and paid at the end.">
      <template #actions>
        <UiButton :icon="Plus" @click="edit()">Add a table</UiButton>
        <UiButton variant="primary" :icon="Rows3" @click="openBulk">Add tables</UiButton>
      </template>
    </UiPageHeader>
    <div class="toolbar">
      <UiTabs v-model="tab" :tabs="tabs" />
      <UiSelect v-if="stores.length > 1 && (tab === 'tables' || tab === 'floor')" v-model="locationId" :options="stores.map((l) => ({ value: l.id, label: l.name }))" aria-label="Store" class="toolbar__store" />
    </div>

    <template v-if="tab === 'tables'">
      <div v-if="tables.isLoading.value" class="ui-card pad"><UiSkeleton :lines="4" /></div>
      <UiCard v-else-if="!tables.data.value?.length" flush>
        <UiEmptyState :icon="Utensils" title="No tables yet" description="Add your tables, for example 1 to 12 inside and 1 to 6 on the terrace.">
          <UiButton variant="primary" :icon="Rows3" @click="openBulk">Add tables</UiButton>
        </UiEmptyState>
      </UiCard>
      <div v-else class="ui-stack">
        <UiCard v-for="a in areas" :key="a.area" :title="a.area || 'No area'" :description="`${a.list.length} table${a.list.length === 1 ? '' : 's'}`">
          <div class="tables">
            <button v-for="t in a.list" :key="t.id" type="button" class="table" :class="{ off: !t.active }" :aria-label="`Table ${t.name}${t.active ? '' : ', not in use'}`" @click="edit(t)">
              {{ t.name }}<span v-if="!t.active" class="table__off">not in use</span>
            </button>
          </div>
        </UiCard>
      </div>
    </template>

    <template v-else-if="tab === 'floor'">
      <div v-if="tables.isLoading.value" class="ui-card pad"><UiSkeleton :lines="4" /></div>
      <UiCard v-else-if="!tables.data.value?.length" flush>
        <UiEmptyState :icon="Utensils" title="No tables yet" description="Add your tables first, then lay them out the way the room looks." />
      </UiCard>
      <UiCard v-else title="Floor plan" description="Lay out each area the way the room looks. The till shows tables where they stand; tables left off the plan are listed below it.">
        <div v-if="areas.length > 1" class="area-chips" role="tablist" aria-label="Area">
          <button v-for="a in areas" :key="a.area" type="button" role="tab" class="chip" :aria-selected="floorArea === a.area" :class="{ active: floorArea === a.area }" @click="floorArea = a.area">{{ a.area || 'No area' }}</button>
        </div>
        <FloorPlanEditor :key="`${locationId}:${floorArea}`" :tables="floorTables" :saving="saveLayout.isPending.value" @save="(t) => saveLayout.mutate(t)" />
      </UiCard>
    </template>

    <template v-else-if="tab === 'charges'">
      <UiCard title="Service charge & tips" description="A service charge is added as its own line, with VAT like any other sale; it counts as sales revenue. Tips are paid on top and owed to your staff.">
        <form class="ui-stack" @submit.prevent="saveCharges.mutate(undefined)">
          <div class="form-grid">
            <UiFormField label="Service charge" hint="Leave empty for none" :error="chargeErrors.serviceChargePercent">
              <template #default="{ id }"><UiDecimalInput :id="id" v-model="charges.serviceChargePercent" suffix="%" placeholder="e.g. 10" /></template>
            </UiFormField>
            <UiFormField label="Added to" :error="chargeErrors.serviceChargeScope">
              <template #default="{ id }"><UiSelect :id="id" v-model="charges.serviceChargeScope" :options="scopeOptions" :disabled="!Number(charges.serviceChargePercent)" /></template>
            </UiFormField>
          </div>
          <p class="muted small">Cashiers who may give discounts can take it off a sale, and anyone can add it to a counter sale. Sales made offline have none.</p>
          <UiSwitch v-model="charges.tipsEnabled" label="Take tips at the till" description="The cashier types the tip at payment; it is paid on top of the total. Tips are not refunded and show per cashier in the Cashiers report." />
          <div><UiButton variant="primary" :loading="saveCharges.isPending.value" @click="saveCharges.mutate(undefined)">Save</UiButton></div>
        </form>
      </UiCard>
    </template>

    <template v-else>
      <div v-if="cancelled.isLoading.value" class="ui-card pad"><UiSkeleton :lines="4" /></div>
      <UiCard v-else-if="!cancelled.data.value?.data.length" flush>
        <UiEmptyState :icon="Utensils" title="No cancelled bills" description="Bills closed without payment are listed here with their items and the reason given." />
      </UiCard>
      <UiCard v-else flush>
        <ul class="cancelled">
          <li v-for="b in cancelled.data.value.data" :key="b.id" class="cb">
            <div class="cb__head">
              <strong>{{ b.label }}</strong>
              <span class="tabular">{{ formatMoney(b.total, session.currency) }}</span>
            </div>
            <p class="cb__meta">{{ b.cancelledAt ? formatDateTime(b.cancelledAt, session.timezone) : '' }} · {{ b.cancelledByName ?? 'Unknown' }}<template v-if="stores.length > 1"> · {{ b.locationName }}</template></p>
            <p v-if="b.items.length" class="cb__items">{{ b.items.map((i) => `${formatQuantity(i.quantity)} × ${i.productName}`).join(', ') }}</p>
            <p v-else class="cb__items muted">No items</p>
            <p v-if="b.reason" class="cb__reason">“{{ b.reason }}”</p>
          </li>
        </ul>
        <div v-if="cancelled.data.value.meta.total > cancelled.data.value.data.length" class="more">
          <UiButton :loading="cancelled.isFetching.value" @click="pageSize += 25">Show more</UiButton>
        </div>
      </UiCard>
    </template>

    <UiModal v-model:open="bulkOpen" title="Add tables" description="Numbered tables in one area. Names already in use are skipped." size="sm">
      <form class="ui-stack" @submit.prevent="addBulk.mutate(undefined)">
        <UiFormField label="Area" hint="e.g. Inside, Terrace, Upstairs" :error="bulkErrors.area">
          <template #default="{ id }"><UiTextInput :id="id" v-model="bulk.area" list="table-areas" maxlength="60" /></template>
        </UiFormField>
        <div class="form-grid">
          <UiFormField label="From" :error="bulkErrors.from"><template #default="{ id }"><UiNumberInput :id="id" v-model="bulk.from" :decimals="0" :min="0" /></template></UiFormField>
          <UiFormField label="To" :error="bulkErrors.to"><template #default="{ id }"><UiNumberInput :id="id" v-model="bulk.to" :decimals="0" :min="0" /></template></UiFormField>
        </div>
        <UiFormField label="Before the number" hint="Optional, e.g. T for T1, T2…" :error="bulkErrors.prefix">
          <template #default="{ id }"><UiTextInput :id="id" v-model="bulk.prefix" maxlength="20" /></template>
        </UiFormField>
        <p v-if="bulkPreview" class="muted">Adds {{ bulkPreview }}{{ bulk.area.trim() ? ` in ${bulk.area.trim()}` : '' }}.</p>
      </form>
      <template #footer>
        <UiButton @click="bulkOpen = false">Cancel</UiButton>
        <UiButton variant="primary" :loading="addBulk.isPending.value" :disabled="!bulkPreview" @click="addBulk.mutate(undefined)">Add tables</UiButton>
      </template>
    </UiModal>

    <UiModal v-model:open="editOpen" :title="editing ? `Table ${editing.name}` : 'Add a table'" size="sm">
      <form class="ui-stack" @submit.prevent="save.mutate(undefined)">
        <UiFormField label="Name" required :error="errors.name"><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" maxlength="40" autofocus placeholder="e.g. 7, T7, Bar 2" /></template></UiFormField>
        <UiFormField label="Area" :error="errors.area"><template #default="{ id }"><UiTextInput :id="id" v-model="form.area" list="table-areas" maxlength="60" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Shape"><template #default="{ id }"><UiSelect :id="id" v-model="form.shape" :options="[{ value: 'square', label: 'Square' }, { value: 'round', label: 'Round' }]" /></template></UiFormField>
          <UiFormField label="Seats" :error="errors.seats"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.seats" :decimals="0" :min="1" placeholder="Optional" /></template></UiFormField>
        </div>
        <UiSwitch v-if="editing" v-model="form.active" label="In use" description="Turn off to hide it at the till without deleting it." />
      </form>
      <template #footer>
        <UiButton v-if="editing" class="danger-left" variant="ghost" :loading="remove.isPending.value" @click="askRemove">Delete</UiButton>
        <UiButton @click="editOpen = false">Cancel</UiButton>
        <UiButton variant="primary" :loading="save.isPending.value" :disabled="!form.name.trim()" @click="save.mutate(undefined)">Save</UiButton>
      </template>
    </UiModal>
    <datalist id="table-areas"><option v-for="a in areaNames" :key="a" :value="a" /></datalist>
  </div>
</template>
<style scoped>
.toolbar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap; margin-bottom: var(--space-4); }
.toolbar__store { max-width: 240px; }
.area-chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-3); }
.chip { padding: 4px 12px; border: 1px solid var(--border); border-radius: var(--radius-full, 999px); background: var(--surface); color: var(--text); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.chip.active { border-color: var(--primary); background: color-mix(in srgb, var(--primary) 12%, var(--surface)); color: var(--primary-text, var(--primary)); }
.small { font-size: var(--text-sm); margin: 0; }
.tables { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.table {
  display: inline-flex; flex-direction: column; align-items: center; justify-content: center; min-width: 64px; height: 56px; padding: 0 var(--space-3);
  border: 1px solid var(--border-strong); border-radius: var(--radius-md); background: var(--surface); color: var(--text); font: inherit; font-weight: var(--weight-semibold); cursor: pointer;
}
.table:hover { border-color: var(--primary); }
.table:focus-visible { outline: 2px solid var(--focus-ring, var(--primary)); outline-offset: 2px; }
.table.off { border-style: dashed; color: var(--text-subtle); }
.table__off { font-size: var(--text-xs); font-weight: var(--weight-normal, 400); }
.cancelled { list-style: none; margin: 0; padding: 0; }
.cb { padding: var(--space-4) var(--space-5); border-bottom: 1px solid var(--border); }
.cb:last-child { border-bottom: 0; }
.cb__head { display: flex; justify-content: space-between; gap: var(--space-3); }
.cb__meta, .cb__items, .cb__reason { margin: 4px 0 0; font-size: var(--text-sm); }
.cb__meta { color: var(--text-muted); }
.cb__reason { font-style: italic; }
.more { display: flex; justify-content: center; padding: var(--space-3); border-top: 1px solid var(--border); }
.danger-left { margin-right: auto; color: var(--danger-text); }
.pad { padding: var(--space-5); }
</style>
