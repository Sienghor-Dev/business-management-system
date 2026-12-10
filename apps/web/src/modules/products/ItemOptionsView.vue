<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { ArrowDown, ArrowUp, CookingPot, FolderPlus, ListChecks, Pencil, Plus, Trash2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiEmptyState, UiFormField, UiModal, UiNumberInput, UiPageHeader, UiPermissionGate, UiSelect, UiSkeleton, UiStatusBadge, UiSwitch, UiTextInput, formatMoney, useConfirm } from '@bms/ui';
import { api } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { Category, OptionGroup, RecipeLine } from '@/app/types';
import IngredientsEditor, { type IngredientRow } from './recipes/IngredientsEditor.vue';

/** Item options (Advanced POS): choices such as Size or Toppings, offered on products at the till. */
const session = useSession();
const confirm = useConfirm();
const groups = useApiQuery(['option-groups'], () => api.get<{ data: OptionGroup[] }>('/option-groups').then((r) => r.data));
const categories = useApiQuery(['categories'], () => api.get<{ data: Category[] }>('/categories').then((r) => r.data));
const categoryOptions = computed(() => {
  const list = categories.data.value ?? [];
  const walk = (pid: string | null, depth: number): { value: string; label: string }[] => list.filter((c) => c.parentId === pid && c.active).flatMap((c) => [{ value: c.id, label: `${'— '.repeat(depth)}${c.name}` }, ...walk(c.id, depth + 1)]);
  return walk(null, 0);
});

// Tax by option (with the tax engine): an option such as "Take away" can tax the item with another code.
const taxOn = computed(() => session.hasFeature('tax.engine') && session.can(['tax.view', 'tax.manage']));
const tax = useApiQuery(['finance', 'tax'], () => api.get<{ data: { profile: { vatRegistered?: boolean } | null; codes: { id: string; code: string; name: string; appliesTo: string; active: boolean }[] } }>('/finance/tax').then((r) => r.data), { enabled: () => taxOn.value });
const taxCodes = computed(() => (tax.data.value?.profile?.vatRegistered ? tax.data.value.codes.filter((c) => c.active && c.appliesTo !== 'purchases') : []));
const taxColumn = computed(() => taxCodes.value.length > 0 || form.options.some((r) => r.taxCodeId));
const taxOptions = computed(() => [{ value: '', label: "Item's own" }, ...taxCodes.value.map((c) => ({ value: c.id, label: c.code }))]);
const taxName = (id: string | null | undefined) => (id ? (tax.data.value?.codes.find((c) => c.id === id)?.code ?? 'other tax') : '');

const price = (v: string) => (Number(v) === 0 ? '' : `${Number(v) > 0 ? '+' : '−'}${formatMoney(String(Math.abs(Number(v))), session.currency)}`);
const ruleOf = (g: { minSelect: number; maxSelect: number }) =>
  g.minSelect === 1 && g.maxSelect === 1 ? 'Choose 1' : g.minSelect === 0 && g.maxSelect === 1 ? 'Choose 1 or none' : g.minSelect === 0 ? `Up to ${g.maxSelect}` : `${g.minSelect} to ${g.maxSelect}`;

// Create / edit a group. The rule is picked from plain choices; "several" shows the numbers.
type Rule = 'one' | 'optional' | 'several';
interface Row { id?: string; name: string; priceDelta: string; isDefault: boolean; active: boolean; taxCodeId: string }
const open = ref(false);
const editingId = ref<string | null>(null);
const form = reactive({ name: '', rule: 'one' as Rule, min: '0', max: '3', active: true, options: [] as Row[] });
const blankRow = (): Row => ({ name: '', priceDelta: '', isDefault: false, active: true, taxCodeId: '' });
function edit(g?: OptionGroup) {
  editingId.value = g?.id ?? null;
  const rule: Rule = !g || (g.minSelect === 1 && g.maxSelect === 1) ? 'one' : g.minSelect === 0 && g.maxSelect === 1 ? 'optional' : 'several';
  Object.assign(form, {
    name: g?.name ?? '', rule, min: String(g?.minSelect ?? 0), max: String(g && rule === 'several' ? g.maxSelect : 3), active: g?.active ?? true,
    options: g ? g.options.map((o) => ({ id: o.id, name: o.name, priceDelta: Number(o.priceDelta) ? String(Number(o.priceDelta)) : '', isDefault: o.isDefault, active: o.active, taxCodeId: o.taxCodeId ?? '' })) : [blankRow(), blankRow()],
  });
  open.value = true;
}
function move(i: number, by: number) {
  const [r] = form.options.splice(i, 1);
  form.options.splice(i + by, 0, r!);
}
/** One default where only one can be chosen. */
function setDefault(row: Row, on: boolean) {
  if (on && form.rule !== 'several') for (const r of form.options) r.isDefault = false;
  row.isDefault = on;
}
const body = computed(() => ({
  name: form.name.trim(),
  minSelect: form.rule === 'one' ? 1 : form.rule === 'optional' ? 0 : Number(form.min || 0),
  maxSelect: form.rule === 'several' ? Number(form.max || 1) : 1,
  active: form.active,
  options: form.options.filter((r) => r.name.trim()).map((r) => ({ ...(r.id ? { id: r.id } : {}), name: r.name.trim(), priceDelta: r.priceDelta || '0', isDefault: r.isDefault, active: r.active, taxCodeId: r.taxCodeId || null })),
}));
const save = useApiMutation(() => (editingId.value ? api.put(`/option-groups/${editingId.value}`, body.value) : api.post('/option-groups', body.value)), {
  success: 'Options saved',
  invalidate: [['option-groups']],
  onSuccess: () => (open.value = false),
});
const errors = computed(() => fieldErrors(save.error.value));

const remove = useApiMutation((id: string) => api.delete(`/option-groups/${id}`), { success: 'Option group deleted', invalidate: [['option-groups']] });
async function askRemove(g: OptionGroup) {
  const r = await confirm({ title: `Delete "${g.name}"?`, message: `It is taken off ${g.productCount} product${g.productCount === 1 ? '' : 's'}. Past sales keep the options they were sold with.`, confirmLabel: 'Delete', tone: 'danger' });
  if (r.confirmed) remove.mutate(g.id);
}

// Recipes (Pro): ingredients each option adds ("Large: +0.1 L milk") or swaps ("Oat: −0.2 L milk, +0.2 L oat milk").
const recipesOn = computed(() => session.hasFeature('pos_advanced.recipes'));
const ingGroup = ref<OptionGroup | null>(null);
const ingRows = ref<Record<string, IngredientRow[]>>({});
const ingLoading = ref(false);
async function editIngredients(g: OptionGroup) {
  ingGroup.value = g;
  ingLoading.value = true;
  ingRows.value = {};
  try {
    const current = (await api.get<{ data: Record<string, RecipeLine[]> }>(`/option-groups/${g.id}/ingredients`)).data;
    ingRows.value = Object.fromEntries(g.options.map((o) => [o.id, (current[o.id] ?? []).map((l) => ({ ingredientId: l.ingredientId, quantity: l.quantity }))]));
  } finally {
    ingLoading.value = false;
  }
}
const linesOf = (rows: IngredientRow[]) => rows.filter((r) => r.ingredientId && Number(r.quantity) !== 0).map((r) => ({ ingredientId: r.ingredientId, quantity: r.quantity }));
const saveIngredients = useApiMutation(
  async () => {
    for (const [optionId, rows] of Object.entries(ingRows.value)) await api.put(`/options/${optionId}/ingredients`, { lines: linesOf(rows) });
  },
  { success: 'Ingredients saved', invalidate: [['recipe']], onSuccess: () => (ingGroup.value = null) },
);

// Offer a group on a whole category (and its sub-categories).
const attaching = ref<OptionGroup | null>(null);
const attachCategory = ref<string | null>(null);
const attach = useApiMutation(() => api.post<{ data: { added: number } }>(`/option-groups/${attaching.value!.id}/attach`, { categoryId: attachCategory.value }), {
  success: (r) => `Added to ${r.data.added} product${r.data.added === 1 ? '' : 's'}`,
  invalidate: [['option-groups'], ['product-options']],
  onSuccess: () => (attaching.value = null),
});
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Item options" description="Choices the customer makes at the till, such as size, sugar level or toppings. Each can change the price.">
      <template #actions><UiPermissionGate permission="options.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">New option group</UiButton></UiPermissionGate></template>
    </UiPageHeader>

    <div v-if="groups.isLoading.value" class="ui-card pad"><UiSkeleton :lines="5" /></div>
    <UiCard v-else-if="!groups.data.value?.length" flush>
      <UiEmptyState :icon="ListChecks" title="No item options yet" description="Create a group such as Size (Small, Medium, Large) and offer it on your drinks.">
        <UiPermissionGate permission="options.manage"><UiButton variant="primary" :icon="Plus" @click="edit()">Create an option group</UiButton></UiPermissionGate>
      </UiEmptyState>
    </UiCard>
    <div v-else class="ui-stack">
      <UiCard v-for="g in groups.data.value" :key="g.id">
        <template #header>
          <div class="gh">
            <h2 class="gh__name">{{ g.name }}</h2>
            <span class="gh__rule">{{ ruleOf(g) }}</span>
            <UiStatusBadge v-if="!g.active" status="inactive" />
          </div>
        </template>
        <template #actions>
          <UiPermissionGate permission="options.manage">
            <UiButton size="sm" variant="ghost" :icon="FolderPlus" @click="attaching = g; attachCategory = null">Add to category</UiButton>
          </UiPermissionGate>
          <UiPermissionGate v-if="recipesOn" permission="recipes.manage">
            <UiButton size="sm" variant="ghost" :icon="CookingPot" @click="editIngredients(g)">Ingredients</UiButton>
          </UiPermissionGate>
          <UiPermissionGate permission="options.manage">
            <UiButton size="sm" variant="ghost" icon-only :icon="Pencil" :label="`Edit ${g.name}`" @click="edit(g)" />
            <UiButton size="sm" variant="ghost" icon-only :icon="Trash2" :label="`Delete ${g.name}`" @click="askRemove(g)" />
          </UiPermissionGate>
        </template>
        <div class="chips">
          <span v-for="o in g.options" :key="o.id" class="chip" :class="{ off: !o.active }">
            {{ o.name }}<span v-if="price(o.priceDelta)" class="chip__price tabular">{{ price(o.priceDelta) }}</span><span v-if="o.isDefault" class="chip__tag">default</span><span v-if="o.taxCodeId" class="chip__tag">{{ taxName(o.taxCodeId) }}</span><span v-if="!o.active" class="chip__tag">hidden</span>
          </span>
        </div>
        <p class="used">On {{ g.productCount }} product{{ g.productCount === 1 ? '' : 's' }}<template v-if="!g.productCount"> — add it to a category, or to a product from its page</template></p>
      </UiCard>
    </div>

    <UiModal v-model:open="open" :title="editingId ? `Edit ${form.name || 'option group'}` : 'New option group'" size="lg">
      <form id="og-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
        <div class="form-grid">
          <UiFormField label="Name" :error="errors.name" required><template #default="{ id }"><UiTextInput :id="id" v-model="form.name" placeholder="Size" autofocus /></template></UiFormField>
          <UiFormField label="The customer chooses">
            <template #default="{ id }">
              <UiSelect :id="id" v-model="form.rule" :options="[{ value: 'one', label: 'Exactly 1 (required)' }, { value: 'optional', label: '1 or none' }, { value: 'several', label: 'Several' }]" />
            </template>
          </UiFormField>
        </div>
        <div v-if="form.rule === 'several'" class="form-grid">
          <UiFormField label="At least" :error="errors.minSelect"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.min" :decimals="0" :min="0" /></template></UiFormField>
          <UiFormField label="At most" :error="errors.maxSelect"><template #default="{ id }"><UiNumberInput :id="id" v-model="form.max" :decimals="0" :min="1" /></template></UiFormField>
        </div>
        <fieldset class="rows">
          <legend>Options</legend>
          <div class="row row--head" :class="{ 'row--tax': taxColumn }" aria-hidden="true"><span>Name</span><span>Price change</span><span v-if="taxColumn">Tax</span><span>Default</span><span>Shown</span><span /></div>
          <div v-for="(r, i) in form.options" :key="i" class="row" :class="{ 'row--tax': taxColumn }">
            <UiTextInput v-model="r.name" :aria-label="`Option ${i + 1} name`" placeholder="Large" />
            <UiCurrencyInput v-model="r.priceDelta" :currency="session.currency" allow-negative :aria-label="`Option ${i + 1} price change`" placeholder="0" />
            <UiSelect v-if="taxColumn" v-model="r.taxCodeId" :options="taxOptions" :aria-label="`Option ${i + 1} tax`" />
            <UiCheckbox :model-value="r.isDefault" :aria-label="`Option ${i + 1} chosen by default`" @update:model-value="(v: boolean) => setDefault(r, v)" />
            <UiCheckbox v-model="r.active" :aria-label="`Option ${i + 1} shown at the till`" />
            <span class="row__act">
              <UiButton size="sm" variant="ghost" icon-only :icon="ArrowUp" label="Move up" :disabled="i === 0" @click="move(i, -1)" />
              <UiButton size="sm" variant="ghost" icon-only :icon="ArrowDown" label="Move down" :disabled="i === form.options.length - 1" @click="move(i, 1)" />
              <UiButton size="sm" variant="ghost" icon-only :icon="Trash2" label="Remove option" :disabled="form.options.length === 1" @click="form.options.splice(i, 1)" />
            </span>
          </div>
          <UiButton variant="ghost" :icon="Plus" @click="form.options.push(blankRow())">Add option</UiButton>
          <p v-if="errors.options" class="err">{{ errors.options }}</p>
        </fieldset>
        <UiSwitch v-if="editingId" v-model="form.active" label="Offered at the till" description="Turn off to stop offering it without taking it off products." />
      </form>
      <template #footer>
        <UiButton @click="open = false">Cancel</UiButton>
        <UiButton variant="primary" type="submit" form="og-form" :loading="save.isPending.value" :disabled="!form.name.trim() || !body.options.length">Save</UiButton>
      </template>
    </UiModal>

    <UiModal :open="!!ingGroup" :title="`Ingredients for ${ingGroup?.name ?? ''}`" description="What each choice adds to the product's recipe, per item. Use a minus to take something out, e.g. oat milk: −0.2 milk and +0.2 oat milk." size="lg" @update:open="(v) => !v && (ingGroup = null)">
      <UiSkeleton v-if="ingLoading" :lines="4" />
      <div v-else class="ui-stack">
        <section v-for="o in ingGroup?.options ?? []" :key="o.id" class="ing-opt">
          <h3 class="ing-opt__name">{{ o.name }}</h3>
          <IngredientsEditor v-if="ingRows[o.id]" v-model="ingRows[o.id]!" allow-negative label="Add or take out an ingredient" />
        </section>
      </div>
      <template #footer>
        <UiButton @click="ingGroup = null">Cancel</UiButton>
        <UiButton variant="primary" :loading="saveIngredients.isPending.value" :disabled="ingLoading" @click="saveIngredients.mutate(undefined)">Save</UiButton>
      </template>
    </UiModal>

    <UiModal :open="!!attaching" :title="`Add ${attaching?.name ?? ''} to a category`" size="sm" @update:open="(v) => !v && (attaching = null)">
      <div class="ui-stack">
        <UiFormField label="Category" hint="Every product in it and its sub-categories offers this group, after the groups it already has.">
          <template #default="{ id }"><UiSelect :id="id" v-model="attachCategory" :options="categoryOptions" placeholder="Choose a category" /></template>
        </UiFormField>
        <UiAlert v-if="!categoryOptions.length" tone="info">Create categories first, or add the group from a product's page.</UiAlert>
      </div>
      <template #footer>
        <UiButton @click="attaching = null">Cancel</UiButton>
        <UiButton variant="primary" :disabled="!attachCategory" :loading="attach.isPending.value" @click="attach.mutate(undefined)">Add</UiButton>
      </template>
    </UiModal>
  </div>
</template>
<style scoped>
.pad { padding: var(--space-5); }
.gh { display: flex; align-items: baseline; gap: var(--space-3); flex-wrap: wrap; }
.gh__name { margin: 0; font-size: var(--text-lg, 17px); font-weight: var(--weight-semibold, 600); }
.gh__rule { font-size: var(--text-sm); color: var(--text-muted); }
.chips { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.chip { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 99px; background: var(--surface-sunken); border: 1px solid var(--border); font-size: var(--text-sm); }
.chip.off { opacity: 0.6; }
.chip__price { color: var(--text-muted); }
.chip__tag { font-size: 11px; padding: 0 6px; border-radius: 99px; background: var(--primary-soft); color: var(--primary-text); }
.used { margin: var(--space-3) 0 0; font-size: var(--text-sm); color: var(--text-muted); }
.rows { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.rows legend { font-weight: var(--weight-medium); margin-bottom: var(--space-2); }
.row { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1.3fr) 64px 56px 104px; gap: var(--space-2); align-items: center; }
.row--tax { grid-template-columns: minmax(0, 2fr) minmax(0, 1.2fr) minmax(0, 1.2fr) 64px 56px 104px; }
.row--head { font-size: var(--text-xs, 12px); color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.04em; }
.row__act { display: inline-flex; }
.ing-opt { display: flex; flex-direction: column; gap: var(--space-2); padding-bottom: var(--space-3); border-bottom: 1px solid var(--border); }
.ing-opt:last-child { border-bottom: 0; }
.ing-opt__name { margin: 0; font-size: var(--text-sm); font-weight: var(--weight-semibold, 600); }
.err { margin: 0; color: var(--danger-text); font-size: var(--text-sm); }
@media (max-width: 640px) {
  .row { grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); }
  .row--head { display: none; }
  .row__act { grid-column: 1 / -1; justify-content: flex-end; }
}
</style>
