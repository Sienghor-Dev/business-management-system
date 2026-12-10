<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { Coins, Search, Type, UserPlus, X } from 'lucide-vue-next';
import { UiButton, UiFormField, UiModal, UiTextInput } from '@bms/ui';
import { api, errorMessage, type Paged } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Customer, CustomerListItem } from '@/app/types';

/**
 * The customer at the till: search by name or phone, add a new one without leaving the sale, or just put
 * a name on this receipt (a walk-in, no profile).
 */
export interface PickedCustomer { id: string; name: string; phone: string | null; loyaltyPoints: number; /** Added on this device while offline: sent with the sale. */ isNew?: boolean }
const model = defineModel<PickedCustomer | null>({ required: true });
const walkInName = defineModel<string>('name', { default: '' });
const props = defineProps<{
  showPoints?: boolean;
  /** Offline selling: search these saved customers on the device instead of the server; one added goes to `addedOffline`. */
  offlineCustomers?: PickedCustomer[] | null;
}>();
const emit = defineEmits<{ addedOffline: [customer: PickedCustomer] }>();
const session = useSession();
const canAdd = computed(() => session.can(['customers.create', 'customers.manage']));

const text = ref('');
const debounced = ref('');
const open = ref(false);
const active = ref(0);
let t: ReturnType<typeof setTimeout>;
watch(text, (v) => {
  clearTimeout(t);
  t = setTimeout(() => (debounced.value = v.trim()), 150);
  open.value = !!v.trim();
  active.value = 0;
});
const results = useApiQuery(
  computed(() => ['customers', 'picker', debounced.value]),
  () => api.get<Paged<CustomerListItem>>('/customers', { search: debounced.value, pageSize: 6, sort: 'recent' }).then((r) => r.data),
  { enabled: () => debounced.value.length > 0 && !props.offlineCustomers, keepPrevious: true },
);
const digits = (v: string) => v.replace(/\D/g, '');
type Option = { id: string; name: string; phone: string | null; email?: string | null; loyaltyPoints: number; isNew?: boolean };
const items = computed<Option[]>(() => {
  if (!props.offlineCustomers) return results.data.value ?? [];
  const q = debounced.value.toLowerCase();
  const d = digits(q);
  return q ? props.offlineCustomers.filter((c) => c.name.toLowerCase().includes(q) || (d.length >= 3 && digits(c.phone ?? '').includes(d))).slice(0, 6) : [];
});
/** Options: matches, "Add …" when the user may add customers, then "name only". */
const addIndex = computed(() => (canAdd.value ? items.value.length : -1));
const nameIndex = computed(() => items.value.length + (canAdd.value ? 1 : 0));
const optionCount = computed(() => nameIndex.value + 1);

function choose(c: Option | CustomerListItem | Customer) {
  model.value = { id: c.id, name: c.name, phone: c.phone, loyaltyPoints: c.loyaltyPoints, ...('isNew' in c && c.isNew ? { isNew: true } : {}) };
  walkInName.value = '';
  text.value = '';
  open.value = false;
}
function useName() {
  walkInName.value = text.value.trim();
  text.value = '';
  open.value = false;
}
function onEnter() {
  if (active.value < items.value.length) return items.value[active.value] && choose(items.value[active.value]!);
  if (active.value === addIndex.value) return startAdd();
  useName();
}
function onFocusOut(e: FocusEvent) {
  if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) open.value = false;
}

// Quick add: what was typed goes into the phone field if it looks like a number, otherwise the name.
const adding = ref(false);
const draft = reactive({ name: '', phone: '' });
const addError = ref<string | null>(null);
const saving = ref(false);
function startAdd() {
  const typed = text.value.trim();
  const looksLikePhone = /^[+\d][\d\s-]{4,}$/.test(typed);
  Object.assign(draft, { name: looksLikePhone ? '' : typed, phone: looksLikePhone ? typed : '' });
  addError.value = null;
  open.value = false;
  adding.value = true;
}
/**
 * Offline: the customer gets their id on this device and is added on the server with their first sale
 * (or matched to the customer who already has the phone number).
 */
function addOffline() {
  const phone = draft.phone.trim() || null;
  const key = digits(phone ?? '');
  const taken = key ? props.offlineCustomers!.find((c) => digits(c.phone ?? '') === key) : null;
  if (taken) {
    addError.value = `${phone} already belongs to ${taken.name}`;
    return;
  }
  const c: PickedCustomer = { id: crypto.randomUUID(), name: draft.name.trim(), phone, loyaltyPoints: 0, isNew: true };
  emit('addedOffline', c);
  choose(c);
  adding.value = false;
}
async function saveNew() {
  saving.value = true;
  addError.value = null;
  try {
    if (props.offlineCustomers) return addOffline();
    const c = (await api.post<{ data: Customer }>('/customers', { name: draft.name.trim(), phone: draft.phone.trim() || null })).data;
    choose(c);
    adding.value = false;
  } catch (e) {
    addError.value = errorMessage(e);
  } finally {
    saving.value = false;
  }
}
</script>
<template>
  <div class="cp" @focusout="onFocusOut">
    <div v-if="model" class="cp__picked">
      <span class="cp__avatar" aria-hidden="true">{{ model.name.slice(0, 1).toUpperCase() }}</span>
      <span class="cp__who"><strong>{{ model.name }}</strong><span v-if="model.phone" class="cp__sub">{{ model.phone }}</span></span>
      <span v-if="props.showPoints" class="cp__points" :title="`${model.loyaltyPoints} loyalty points`"><Coins aria-hidden="true" />{{ model.loyaltyPoints.toLocaleString() }}</span>
      <button type="button" class="cp__clear" :aria-label="`Remove customer ${model.name}`" @click="model = null"><X /></button>
    </div>
    <div v-else-if="walkInName" class="cp__picked cp__picked--name">
      <span class="cp__who"><strong>{{ walkInName }}</strong><span class="cp__sub">Name on this receipt only</span></span>
      <button type="button" class="cp__clear" :aria-label="`Remove customer name ${walkInName}`" @click="walkInName = ''"><X /></button>
    </div>
    <template v-else>
      <div class="ui-control cp__box">
        <Search class="cp__icon" aria-hidden="true" />
        <input
          v-model="text"
          class="cp__input"
          placeholder="Customer: name or phone"
          role="combobox"
          aria-label="Customer"
          aria-autocomplete="list"
          :aria-expanded="open"
          @keydown.down.prevent="active = Math.min(active + 1, optionCount - 1)"
          @keydown.up.prevent="active = Math.max(active - 1, 0)"
          @keydown.enter.prevent="onEnter"
          @keydown.esc="open = false"
          @focus="open = !!text.trim()"
        />
      </div>
      <ul v-if="open" class="cp__list" role="listbox" aria-label="Customers">
        <li v-for="(c, i) in items" :key="c.id" role="option" :aria-selected="i === active" tabindex="-1" class="cp__item" :class="{ active: i === active }" @mousedown.prevent="choose(c)" @mouseenter="active = i">
          <span class="cp__who"><span class="cell-title">{{ c.name }}</span><span class="cp__sub">{{ c.phone ?? c.email ?? '' }}</span></span>
          <span v-if="props.showPoints && c.loyaltyPoints" class="cp__points"><Coins aria-hidden="true" />{{ c.loyaltyPoints.toLocaleString() }}</span>
        </li>
        <li v-if="!items.length && !canAdd && results.isFetching.value" class="cp__empty">Searching…</li>
        <li v-if="canAdd" role="option" :aria-selected="active === addIndex" tabindex="-1" class="cp__item cp__add" :class="{ active: active === addIndex }" @mousedown.prevent="startAdd" @mouseenter="active = addIndex">
          <UserPlus aria-hidden="true" /> Add “{{ text.trim() }}” as a new customer
        </li>
        <li role="option" :aria-selected="active === nameIndex" tabindex="-1" class="cp__item cp__name" :class="{ active: active === nameIndex }" @mousedown.prevent="useName" @mouseenter="active = nameIndex">
          <Type aria-hidden="true" /> Use “{{ text.trim() }}” for this sale only
        </li>
      </ul>
    </template>

    <UiModal v-model:open="adding" title="New customer" :description="props.offlineCustomers ? 'Offline: saved to Customers with this sale when the connection returns.' : 'Saved to Customers; you can add more details there later.'" size="sm">
      <form id="quick-customer" class="ui-stack" @submit.prevent="saveNew">
        <UiFormField label="Name" required><template #default="{ id }"><UiTextInput :id="id" v-model="draft.name" :autofocus="!draft.name" /></template></UiFormField>
        <UiFormField label="Phone" :error="addError"><template #default="{ id }"><UiTextInput :id="id" v-model="draft.phone" type="tel" inputmode="tel" /></template></UiFormField>
      </form>
      <template #footer>
        <UiButton @click="adding = false">Cancel</UiButton>
        <UiButton variant="primary" type="submit" form="quick-customer" :disabled="!draft.name.trim()" :loading="saving">Add customer</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<style scoped>
.cp { position: relative; min-width: 0; }
.cp__box { display: flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-3); height: var(--control-h-sm); }
.cp__icon { width: 15px; height: 15px; color: var(--text-subtle); flex-shrink: 0; }
.cp__input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; color: inherit; font: inherit; }
.cp__list { position: absolute; z-index: var(--z-dropdown); bottom: calc(100% + 6px); left: 0; right: 0; margin: 0; padding: 6px; list-style: none; background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); max-height: 320px; overflow: auto; animation: ui-pop var(--duration-normal) var(--ease-out); }
.cp__item { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: 8px 10px; border-radius: var(--radius-md); cursor: pointer; min-height: 40px; }
.cp__item.active { background: var(--surface-hover); }
.cp__add { justify-content: flex-start; color: var(--primary-text); font-weight: var(--weight-medium); border-top: 1px solid var(--border); border-radius: 0 0 var(--radius-md) var(--radius-md); margin-top: 4px; }
.cp__add svg, .cp__name svg { width: 16px; height: 16px; }
.cp__name { justify-content: flex-start; color: var(--text-muted); }
.cp__picked--name { background: var(--surface-sunken); box-shadow: inset 0 0 0 1px var(--border); padding-left: 10px; }
.cp__empty { padding: 10px; color: var(--text-muted); }
.cp__who { display: flex; flex-direction: column; min-width: 0; line-height: 1.25; }
.cp__who strong, .cp__who .cell-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.cp__sub { font-size: 12px; color: var(--text-muted); }
.cp__picked { display: flex; align-items: center; gap: var(--space-2); min-height: var(--control-h-sm); padding: 4px 4px 4px 6px; border-radius: var(--radius-md); background: var(--primary-soft); box-shadow: inset 0 0 0 1px var(--primary-soft-border); animation: ui-pop var(--duration-normal) var(--ease-spring) backwards; }
.cp__picked .cp__who { flex: 1; }
.cp__avatar { display: grid; place-items: center; width: 28px; height: 28px; flex-shrink: 0; border-radius: 99px; background: var(--primary); color: var(--on-primary); font-weight: var(--weight-bold); font-size: 13px; }
.cp__points { display: inline-flex; align-items: center; gap: 4px; padding: 2px 8px; border-radius: 99px; background: var(--warning-soft); color: var(--warning-text); font-size: 12px; font-weight: var(--weight-semibold); white-space: nowrap; }
.cp__points svg { width: 13px; height: 13px; }
.cp__clear { display: grid; place-items: center; width: 28px; height: 28px; border: 0; border-radius: 99px; background: none; color: var(--text-muted); cursor: pointer; flex-shrink: 0; }
@media (hover: hover) { .cp__clear:hover { background: color-mix(in srgb, var(--primary) 12%, transparent); color: var(--text); } }
.cp__clear svg { width: 15px; height: 15px; }
@media (pointer: coarse) { .cp__box { height: 44px; } .cp__clear { width: 36px; height: 36px; } }
</style>
