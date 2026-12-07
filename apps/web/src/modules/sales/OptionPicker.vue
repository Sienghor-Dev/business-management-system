<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check } from 'lucide-vue-next';
import { UiButton, UiFormField, UiModal, UiTextInput, formatMoney } from '@bms/ui';
import { dec, toMoney } from '@bms/shared';
import type { TillOptionGroup } from '@/app/types';

/**
 * Item options at the till (Advanced POS): the customer's choices for one item, e.g. Large · 50% sugar ·
 * + Pearls, and a note ("less ice"). Required groups must be chosen; the price updates as you pick.
 */
const props = defineProps<{
  open: boolean;
  productName: string;
  /** The item's own price in the sale currency. */
  basePrice: string;
  currency: string;
  groups: TillOptionGroup[];
  /** Chosen option ids (editing a cart line); defaults are used when absent. */
  initial?: string[] | null;
  initialNote?: string;
  /** "Add" for a new item, "Save" when changing a cart line. */
  confirmLabel?: string;
}>();
const emit = defineEmits<{ 'update:open': [boolean]; confirm: [{ options: string[]; note: string }] }>();

const chosen = ref<Set<string>>(new Set());
const note = ref('');
watch(
  () => props.open,
  (o) => {
    if (!o) return;
    chosen.value = new Set(props.initial ?? props.groups.flatMap((g) => g.options.filter((x) => x.isDefault).map((x) => x.id)));
    note.value = props.initialNote ?? '';
  },
  { immediate: true },
);

const single = (g: TillOptionGroup) => g.maxSelect === 1;
const countIn = (g: TillOptionGroup) => g.options.filter((o) => chosen.value.has(o.id)).length;
function toggle(g: TillOptionGroup, id: string) {
  const next = new Set(chosen.value);
  if (single(g)) {
    const was = next.has(id);
    for (const o of g.options) next.delete(o.id);
    // Tapping the chosen one again clears an optional choice; a required one stays chosen.
    if (!was || g.minSelect > 0) next.add(id);
  } else if (next.has(id)) next.delete(id);
  else if (countIn(g) < g.maxSelect) next.add(id);
  chosen.value = next;
}
const rule = (g: TillOptionGroup) =>
  g.minSelect === 1 && g.maxSelect === 1 ? 'Choose 1' : g.minSelect === 0 && g.maxSelect === 1 ? 'Optional' : g.minSelect === 0 ? `Up to ${g.maxSelect}` : g.minSelect === g.maxSelect ? `Choose ${g.minSelect}` : `Choose ${g.minSelect} to ${g.maxSelect}`;
const missing = computed(() => props.groups.filter((g) => countIn(g) < g.minSelect));
const price = computed(() => toMoney(props.groups.flatMap((g) => g.options).filter((o) => chosen.value.has(o.id)).reduce((s, o) => s.plus(o.priceDelta), dec(props.basePrice))));
const delta = (v: string) => (dec(v).eq(0) ? '' : `${dec(v).gt(0) ? '+' : '−'}${formatMoney(dec(v).abs().toString(), props.currency)}`);

function confirm() {
  if (missing.value.length) return;
  // In the order the product offers them, as on the receipt.
  const ids = props.groups.flatMap((g) => g.options.filter((o) => chosen.value.has(o.id)).map((o) => o.id));
  emit('confirm', { options: ids, note: note.value.trim() });
  emit('update:open', false);
}
</script>
<template>
  <UiModal :open="open" :title="productName" size="sm" @update:open="(v) => emit('update:open', v)">
    <div class="op">
      <section v-for="g in groups" :key="g.id" class="op__group" :aria-labelledby="`og-${g.id}`">
        <header class="op__head">
          <h3 :id="`og-${g.id}`">{{ g.name }}</h3>
          <span class="op__rule" :class="{ need: countIn(g) < g.minSelect }">{{ rule(g) }}</span>
        </header>
        <div class="op__choices" :role="single(g) ? 'radiogroup' : 'group'" :aria-labelledby="`og-${g.id}`">
          <button
            v-for="o in g.options"
            :key="o.id"
            type="button"
            class="op__choice"
            :class="{ on: chosen.has(o.id) }"
            :role="single(g) ? 'radio' : 'checkbox'"
            :aria-checked="chosen.has(o.id)"
            :disabled="!single(g) && !chosen.has(o.id) && countIn(g) >= g.maxSelect"
            @click="toggle(g, o.id)"
          >
            <Check v-if="chosen.has(o.id)" class="op__tick" aria-hidden="true" />
            <span>{{ o.name }}</span>
            <span v-if="delta(o.priceDelta)" class="op__delta tabular">{{ delta(o.priceDelta) }}</span>
          </button>
        </div>
      </section>
      <UiFormField label="Note for this item">
        <template #default="{ id }"><UiTextInput :id="id" v-model="note" maxlength="200" placeholder="e.g. Less ice" @keydown.enter.prevent="confirm" /></template>
      </UiFormField>
    </div>
    <template #footer>
      <span class="op__price tabular">{{ formatMoney(price, currency) }}</span>
      <UiButton @click="emit('update:open', false)">Cancel</UiButton>
      <UiButton variant="primary" :disabled="missing.length > 0" :title="missing.length ? `Choose ${missing[0]!.name.toLowerCase()}` : undefined" @click="confirm">{{ confirmLabel ?? 'Add to sale' }}</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.op { display: flex; flex-direction: column; gap: var(--space-5); }
.op__head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: var(--space-2); }
.op__head h3 { margin: 0; font-size: var(--text-md, 15px); font-weight: var(--weight-semibold, 600); }
.op__rule { font-size: var(--text-sm); color: var(--text-muted); }
.op__rule.need { color: var(--warning-text); font-weight: var(--weight-medium); }
.op__choices { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.op__choice {
  display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 6px 14px; border-radius: 999px;
  border: 1px solid var(--border-strong); background: var(--surface); color: var(--text); font: inherit; cursor: pointer;
  transition: background-color 0.12s, border-color 0.12s;
}
.op__choice:hover:not(:disabled) { border-color: var(--primary); }
.op__choice.on { background: var(--primary-soft); border-color: var(--primary); color: var(--primary-text); font-weight: var(--weight-medium); }
.op__choice:disabled { opacity: 0.45; cursor: not-allowed; }
.op__choice:focus-visible { outline: 2px solid var(--focus-ring, var(--primary)); outline-offset: 2px; }
.op__tick { width: 15px; height: 15px; }
.op__delta { color: var(--text-muted); font-size: var(--text-sm); }
.op__choice.on .op__delta { color: inherit; }
.op__price { margin-right: auto; font-weight: var(--weight-semibold, 600); font-size: 16px; }
</style>
