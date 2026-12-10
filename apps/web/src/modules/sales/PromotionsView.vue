<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Archive, Pause, Pencil, Play, Plus, Tag, X } from 'lucide-vue-next';
import { UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiDataTable, UiDatePicker, UiDecimalInput, UiDrawer, UiEmptyState, UiFormField, UiPageHeader, UiPermissionGate, UiSelect, UiStatusBadge, UiSwitch, UiTextInput, UiTextarea, formatDate, formatMoney, formatQuantity, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, OptionGroup, Product } from '@/app/types';
import ProductPicker from '@/components/ProductPicker.vue';

type State = 'running' | 'scheduled' | 'ended' | 'sold_out' | 'paused' | 'archived';
interface Target { productId: string | null; categoryId: string | null; optionId?: string | null; productName: string | null; categoryName: string | null; optionName?: string | null; optionGroupName?: string | null }
interface Promotion {
  id: string; name: string; description: string | null; discountType: 'percent' | 'amount'; discountValue: string; appliesTo: 'all' | 'products' | 'categories' | 'options';
  startsOn: string | null; endsOn: string | null; maxTotalUnits: string | null; maxUnitsPerSale: string | null; unitsUsed: string; status: string; state: State; targets: Target[];
}
const session = useSession();
const confirm = useConfirm();
const cur = computed(() => session.currency);
const list = useApiQuery(['promotions'], () => api.get<{ data: Promotion[] }>('/promotions').then((r) => r.data));
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
// Promotions on item options ("free topping"): with the Item options feature (Pro).
const optionsOn = computed(() => session.hasFeature('pos_advanced.options'));
const appliesOptions = computed(() => [
  { value: 'products', label: 'Selected products' }, { value: 'categories', label: 'Product categories' }, { value: 'all', label: 'Every product' },
  ...(optionsOn.value || form.appliesTo === 'options' ? [{ value: 'options', label: 'Item options (e.g. a free topping)' }] : []),
]);

const STATE: Record<State, { label: string; tone: 'success' | 'info' | 'neutral' | 'warning' | 'danger' }> = {
  running: { label: 'Running', tone: 'success' }, scheduled: { label: 'Scheduled', tone: 'info' }, ended: { label: 'Ended', tone: 'neutral' },
  sold_out: { label: 'Limit reached', tone: 'warning' }, paused: { label: 'Paused', tone: 'neutral' }, archived: { label: 'Archived', tone: 'neutral' },
};
const discountLabel = (p: Pick<Promotion, 'discountType' | 'discountValue'>) => (p.discountType === 'percent' ? `${Number(p.discountValue)}% off` : `${formatMoney(p.discountValue, cur.value)} off each`);
function targetLabel(p: Promotion) {
  if (p.appliesTo === 'all') return 'All products';
  const names = p.targets.map((t) => t.productName ?? t.categoryName ?? (t.optionName ? `${t.optionGroupName}: ${t.optionName}` : null)).filter(Boolean) as string[];
  const shown = names.slice(0, 3).join(', ');
  return `${p.appliesTo === 'categories' ? 'Categories: ' : p.appliesTo === 'options' ? 'Options: ' : ''}${shown}${names.length > 3 ? ` +${names.length - 3} more` : ''}`;
}
function periodLabel(p: Promotion) {
  if (!p.startsOn && !p.endsOn) return 'Always';
  if (p.startsOn && p.endsOn) return `${formatDate(p.startsOn)} – ${formatDate(p.endsOn)}`;
  return p.startsOn ? `From ${formatDate(p.startsOn)}` : `Until ${formatDate(p.endsOn)}`;
}

// Form
const open = ref(false);
const editingId = ref<string | null>(null);
const blank = () => ({
  name: '', description: '', discountType: 'percent' as 'percent' | 'amount', discountValue: '', appliesTo: 'products' as Promotion['appliesTo'],
  products: [] as { id: string; name: string }[], categoryIds: [] as string[], optionIds: [] as string[], startsOn: '', endsOn: '', maxTotalUnits: '', maxUnitsPerSale: '', active: true,
});
const form = reactive(blank());
const optionGroups = useApiQuery(['option-groups'], () => api.get<{ data: OptionGroup[] }>('/option-groups').then((r) => r.data), { enabled: () => optionsOn.value && open.value });
function edit(p?: Promotion) {
  editingId.value = p?.id ?? null;
  Object.assign(form, blank(), p ? {
    name: p.name, description: p.description ?? '', discountType: p.discountType, discountValue: String(Number(p.discountValue)), appliesTo: p.appliesTo,
    products: p.targets.filter((t) => t.productId).map((t) => ({ id: t.productId!, name: t.productName ?? '' })),
    categoryIds: p.targets.filter((t) => t.categoryId).map((t) => t.categoryId!),
    optionIds: p.targets.filter((t) => t.optionId).map((t) => t.optionId!),
    startsOn: p.startsOn ?? '', endsOn: p.endsOn ?? '',
    maxTotalUnits: p.maxTotalUnits ? String(Number(p.maxTotalUnits)) : '', maxUnitsPerSale: p.maxUnitsPerSale ? String(Number(p.maxUnitsPerSale)) : '',
    active: p.status === 'active',
  } : {});
  open.value = true;
}
function addProduct(p: Product) {
  if (!form.products.some((x) => x.id === p.id)) form.products.push({ id: p.id, name: p.name });
}
function toggleOption(id: string, on: boolean) {
  form.optionIds = on ? [...new Set([...form.optionIds, id])] : form.optionIds.filter((o) => o !== id);
}
function toggleCategory(id: string, on: boolean) {
  form.categoryIds = on ? [...new Set([...form.categoryIds, id])] : form.categoryIds.filter((c) => c !== id);
}
const body = () => ({
  name: form.name, description: form.description || null, discountType: form.discountType, discountValue: form.discountValue || '0', appliesTo: form.appliesTo,
  productIds: form.appliesTo === 'products' ? form.products.map((p) => p.id) : [], categoryIds: form.appliesTo === 'categories' ? form.categoryIds : [],
  optionIds: form.appliesTo === 'options' ? form.optionIds : [],
  startsOn: form.startsOn || null, endsOn: form.endsOn || null, maxTotalUnits: form.maxTotalUnits || null, maxUnitsPerSale: form.maxUnitsPerSale || null,
  status: form.active ? 'active' : 'paused',
});
const save = useApiMutation(() => (editingId.value ? api.put(`/promotions/${editingId.value}`, body()) : api.post('/promotions', body())), {
  success: 'Promotion saved', invalidate: [['promotions']], onSuccess: () => (open.value = false),
});
const errors = computed(() => fieldErrors(save.error.value));
const setStatus = useApiMutation(({ id, status }: { id: string; status: string }) => api.post(`/promotions/${id}/status`, { status }), {
  success: (r: unknown) => ((r as { data?: { status?: string } })?.data?.status === 'archived' ? 'Promotion archived' : 'Promotion updated'), invalidate: [['promotions']],
});
async function archive(p: Promotion) {
  const r = await confirm({ title: `Archive "${p.name}"?`, message: 'It stops applying at the POS and leaves this list. Past sales keep showing it.', confirmLabel: 'Archive', tone: 'danger' });
  if (r.confirmed) setStatus.mutate({ id: p.id, status: 'archived' });
}
</script>
<template>
  <div class="page">
    <UiPageHeader title="Promotions" description="Automatic discounts the POS applies on its own: by product or category, for a period, with optional unit limits.">
      <template #actions><UiPermissionGate permission="promotions.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">New promotion</UiButton></UiPermissionGate></template>
    </UiPageHeader>
    <UiCard flush :padded="false">
      <UiDataTable
        :columns="[{ key: 'name', label: 'Promotion' }, { key: 'discount', label: 'Discount' }, { key: 'period', label: 'Period', hideBelow: 'md' }, { key: 'used', label: 'Units used', align: 'right' }, { key: 'state', label: 'Status' }, { key: 'actions', label: '' }]"
        :rows="list.data.value" :loading="list.isLoading.value"
      >
        <template #cell-name="{ row }"><div class="cell-title">{{ row.name }}</div><div class="cell-sub">{{ targetLabel(row) }}</div></template>
        <template #cell-discount="{ row }">{{ discountLabel(row) }}</template>
        <template #cell-period="{ row }"><span class="muted">{{ periodLabel(row) }}</span></template>
        <template #cell-used="{ row }">{{ formatQuantity(row.unitsUsed) }}<span class="muted"> / {{ row.maxTotalUnits ? formatQuantity(row.maxTotalUnits) : '∞' }}</span><div v-if="row.maxUnitsPerSale" class="cell-sub">max {{ formatQuantity(row.maxUnitsPerSale) }} per sale</div></template>
        <template #cell-state="{ row }"><UiStatusBadge :tone="STATE[row.state as State].tone" :label="STATE[row.state as State].label" /></template>
        <template #cell-actions="{ row }">
          <UiPermissionGate permission="promotions.manage">
            <div class="toolbar">
              <UiButton size="sm" variant="ghost" icon-only :icon="Pencil" label="Edit" @click="edit(row)" />
              <UiButton v-if="row.status === 'active'" size="sm" variant="ghost" icon-only :icon="Pause" label="Pause" @click="setStatus.mutate({ id: row.id, status: 'paused' })" />
              <UiButton v-else size="sm" variant="ghost" icon-only :icon="Play" label="Resume" @click="setStatus.mutate({ id: row.id, status: 'active' })" />
              <UiButton size="sm" variant="ghost" icon-only :icon="Archive" label="Archive" @click="archive(row)" />
            </div>
          </UiPermissionGate>
        </template>
        <template #empty>
          <UiEmptyState :icon="Tag" title="No promotions yet" description="For example: 10% off a product for December, only the first 50 units, max 2 per customer.">
            <UiPermissionGate permission="promotions.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">Create a promotion</UiButton></UiPermissionGate>
          </UiEmptyState>
        </template>
      </UiDataTable>
    </UiCard>

    <UiDrawer :open="open" :title="editingId ? 'Edit promotion' : 'New promotion'" description="Applied automatically at the POS. A cashier's manual discount still applies on top." width="520px" @update:open="(v) => (open = v)">
      <form id="promo-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
        <UiFormField label="Name" required :error="errors.name"><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" placeholder="e.g. Year-end rice deal" /></template></UiFormField>
        <div class="form-grid">
          <UiFormField label="Discount type"><template #default="{ id }"><UiSelect :id="id" v-model="form.discountType" :options="[{ value: 'percent', label: 'Percentage off' }, { value: 'amount', label: 'Amount off each unit' }]" /></template></UiFormField>
          <UiFormField :label="form.discountType === 'percent' ? 'Percentage' : 'Amount off each unit'" required :error="errors.discountValue">
            <template #default="{ id }"><UiDecimalInput v-if="form.discountType === 'percent'" :id="id" v-model="form.discountValue" suffix="%" /><UiCurrencyInput v-else :id="id" v-model="form.discountValue" :currency="cur" /></template>
          </UiFormField>
        </div>
        <UiFormField label="Applies to"><template #default="{ id }"><UiSelect :id="id" v-model="form.appliesTo" :options="appliesOptions" /></template></UiFormField>
        <UiFormField v-if="form.appliesTo === 'products'" label="Products" :error="errors.productIds">
          <template #default>
            <div class="ui-stack">
              <ProductPicker placeholder="Add a product…" @select="addProduct" />
              <ul v-if="form.products.length" class="chips"><li v-for="p in form.products" :key="p.id" class="chip">{{ p.name }}<button type="button" :aria-label="`Remove ${p.name}`" @click="form.products = form.products.filter((x) => x.id !== p.id)"><X /></button></li></ul>
            </div>
          </template>
        </UiFormField>
        <UiFormField v-if="form.appliesTo === 'categories'" label="Categories" :error="errors.categoryIds">
          <template #default>
            <div class="cats"><UiCheckbox v-for="c in categories.data.value ?? []" :key="c.id" :model-value="form.categoryIds.includes(c.id)" :label="c.name" @update:model-value="(v: boolean) => toggleCategory(c.id, v)" /></div>
            <p v-if="!categories.data.value?.length" class="muted">No categories yet.</p>
          </template>
        </UiFormField>
        <UiFormField v-if="form.appliesTo === 'options'" label="Options" hint="The discount comes off the price these options add, on any item they are chosen with. Percentage 100 makes them free." :error="errors.optionIds">
          <template #default>
            <div class="ui-stack">
              <fieldset v-for="g in optionGroups.data.value ?? []" :key="g.id" class="opt-group">
                <legend>{{ g.name }}</legend>
                <div class="cats"><UiCheckbox v-for="o in g.options" :key="o.id" :model-value="form.optionIds.includes(o.id)" :label="Number(o.priceDelta) ? `${o.name} (+${formatMoney(o.priceDelta, cur)})` : o.name" @update:model-value="(v: boolean) => toggleOption(o.id, v)" /></div>
              </fieldset>
              <p v-if="optionGroups.isSuccess.value && !optionGroups.data.value?.length" class="muted">No item options yet. Add them under Item options.</p>
            </div>
          </template>
        </UiFormField>
        <div class="form-grid">
          <UiFormField label="Starts" hint="Blank = now"><template #default="{ id }"><UiDatePicker :id="id" v-model="form.startsOn" /></template></UiFormField>
          <UiFormField label="Ends" hint="Blank = no end" :error="errors.endsOn"><template #default="{ id }"><UiDatePicker :id="id" v-model="form.endsOn" :min="form.startsOn || undefined" /></template></UiFormField>
          <UiFormField label="Limit: total units" hint="e.g. first 10 sold; blank = no limit"><template #default="{ id }"><UiDecimalInput :id="id" v-model="form.maxTotalUnits" :decimals="3" /></template></UiFormField>
          <UiFormField label="Limit: units per sale" hint="Extra units sell at full price"><template #default="{ id }"><UiDecimalInput :id="id" v-model="form.maxUnitsPerSale" :decimals="3" /></template></UiFormField>
        </div>
        <UiFormField label="Note"><template #default="{ id }"><UiTextarea :id="id" v-model="form.description" :rows="2" /></template></UiFormField>
        <UiSwitch v-model="form.active" label="Active" description="Pause it any time without losing the settings." />
      </form>
      <template #footer><UiButton @click="open = false">Cancel</UiButton><UiButton type="submit" form="promo-form" variant="primary" :loading="save.isPending.value">Save promotion</UiButton></template>
    </UiDrawer>
  </div>
</template>
<style scoped>
.toolbar { display: flex; gap: 2px; justify-content: flex-end; }
.chips { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: var(--space-2); }
.chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 6px 4px 10px; border-radius: 99px; background: var(--surface-sunken); border: 1px solid var(--border); font-size: var(--text-sm); }
.chip button { display: grid; place-items: center; border: 0; background: none; padding: 2px; cursor: pointer; color: var(--text-muted); }
.chip svg { width: 13px; height: 13px; }
.opt-group { margin: 0; padding: 0; border: 0; }
.opt-group legend { padding: 0; margin-bottom: var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subtle); }
.cats { display: grid; grid-template-columns: repeat(auto-fill, minmax(160px, 1fr)); gap: var(--space-2); }
</style>
