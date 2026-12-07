<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Minus, Plus } from 'lucide-vue-next';
import { UiButton, UiModal, formatQuantity } from '@bms/ui';

/** Pay part of a bill by item: each person pays for what they had; the rest stays on the bill. */
const props = defineProps<{ open: boolean; label: string; lines: { id: string; name: string; detail: string; quantity: string }[] }>();
const emit = defineEmits<{ 'update:open': [boolean]; confirm: [{ lineId: string; quantity: string }[]] }>();

const qty = ref<Record<string, number>>({});
watch(
  () => props.open,
  (o) => o && (qty.value = Object.fromEntries(props.lines.map((l) => [l.id, 0]))),
  { immediate: true },
);
const max = (l: { quantity: string }) => Number(l.quantity);
/** One item at a time; for a weighed item (2.5 kg) the last step takes the remaining part. */
function step(l: { id: string; quantity: string }, by: number) {
  const now = qty.value[l.id] ?? 0;
  const next = by > 0 ? Math.min(max(l), now + 1) : Number.isInteger(now) ? now - 1 : Math.floor(now);
  qty.value = { ...qty.value, [l.id]: Math.max(0, next) };
}
const chosen = computed(() => props.lines.filter((l) => (qty.value[l.id] ?? 0) > 0).map((l) => ({ lineId: l.id, quantity: String(qty.value[l.id]) })));
const count = computed(() => chosen.value.reduce((s, c) => s + Number(c.quantity), 0));
const all = computed(() => props.lines.every((l) => (qty.value[l.id] ?? 0) === max(l)));
</script>
<template>
  <UiModal :open="open" :title="`Pay part of ${label}`" description="Choose what is paid now. The rest stays on the bill." size="sm" @update:open="(v) => emit('update:open', v)">
    <ul class="pp">
      <li v-for="l in lines" :key="l.id" class="pp__row" :class="{ on: (qty[l.id] ?? 0) > 0 }">
        <div class="pp__info">
          <span class="pp__name">{{ l.name }}</span>
          <span v-if="l.detail" class="pp__detail">{{ l.detail }}</span>
          <span class="pp__of tabular">{{ formatQuantity(l.quantity) }} on the bill</span>
        </div>
        <div class="pp__qty">
          <button type="button" class="pp__btn" :aria-label="`Pay one less ${l.name}`" :disabled="!(qty[l.id] ?? 0)" @click="step(l, -1)"><Minus /></button>
          <output class="tabular" :aria-label="`${l.name} to pay`">{{ formatQuantity(String(qty[l.id] ?? 0)) }}</output>
          <button type="button" class="pp__btn" :aria-label="`Pay one more ${l.name}`" :disabled="(qty[l.id] ?? 0) >= max(l)" @click="step(l, 1)"><Plus /></button>
        </div>
      </li>
    </ul>
    <template #footer>
      <UiButton class="pp__all" variant="ghost" :disabled="all" @click="qty = Object.fromEntries(lines.map((l) => [l.id, max(l)]))">Choose all</UiButton>
      <UiButton @click="emit('update:open', false)">Cancel</UiButton>
      <UiButton variant="primary" :disabled="!chosen.length" @click="emit('confirm', chosen)">Pay for {{ formatQuantity(String(count)) }} item{{ count === 1 ? '' : 's' }}</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.pp { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.pp__row { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) 0; border-bottom: 1px solid var(--border); }
.pp__row:last-child { border-bottom: 0; }
.pp__info { display: flex; flex-direction: column; min-width: 0; }
.pp__name { font-weight: var(--weight-medium); }
.pp__row.on .pp__name { color: var(--primary-text); }
.pp__detail, .pp__of { font-size: var(--text-sm); color: var(--text-muted); }
.pp__qty { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }
.pp__qty output { min-width: 32px; text-align: center; font-weight: var(--weight-semibold); }
.pp__btn { display: grid; place-items: center; width: 36px; height: 36px; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--surface-sunken); color: var(--text-muted); cursor: pointer; }
.pp__btn:disabled { opacity: 0.45; cursor: default; }
.pp__btn svg { width: 15px; height: 15px; }
.pp__all { margin-right: auto; }
</style>
