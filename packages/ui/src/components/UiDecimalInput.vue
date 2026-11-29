<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Minus, Plus } from 'lucide-vue-next';
/**
 * Exact decimal input: the model is always a string (never a float), validated
 * against the allowed number of decimals. Used by NumberInput and CurrencyInput.
 */
const model = defineModel<string | null | undefined>();
const props = withDefaults(defineProps<{ decimals?: number; allowNegative?: boolean; prefix?: string; suffix?: string; invalid?: boolean; stepper?: boolean; step?: number; min?: number; align?: 'left' | 'right' }>(), { decimals: 2, align: 'right', step: 1 });
defineOptions({ inheritAttrs: false });
const text = ref(model.value ?? '');
watch(model, (v) => {
  if ((v ?? '') !== text.value.replace(/,/g, '')) text.value = v ?? '';
});
const pattern = computed(() => new RegExp(`^${props.allowNegative ? '-?' : ''}\\d*${props.decimals > 0 ? `(\\.\\d{0,${props.decimals}})?` : ''}$`));
function onInput(e: Event) {
  const el = e.target as HTMLInputElement;
  const raw = el.value.replace(/,/g, '').trim();
  if (raw === '' || pattern.value.test(raw)) {
    text.value = raw;
    model.value = raw === '' || raw === '-' || raw === '.' ? '' : raw.replace(/\.$/, '');
  } else el.value = text.value;
}
function bump(dir: 1 | -1) {
  const current = Number(text.value || 0);
  let next = current + dir * props.step;
  if (props.min !== undefined) next = Math.max(props.min, next);
  // Integer steps on a decimal-safe string.
  const s = Number.isInteger(props.step) && Number.isInteger(current) ? String(next) : next.toFixed(props.decimals);
  text.value = s;
  model.value = s;
}
</script>
<template>
  <div class="ui-control dec" :aria-invalid="invalid || undefined">
    <button v-if="stepper" type="button" class="dec__step" tabindex="-1" aria-label="Decrease" @click="bump(-1)"><Minus /></button>
    <span v-if="prefix" class="dec__affix">{{ prefix }}</span>
    <input v-bind="$attrs" :value="text" inputmode="decimal" autocomplete="off" class="dec__el tabular" :style="{ textAlign: align }" :aria-invalid="invalid || undefined" @input="onInput" />
    <span v-if="suffix" class="dec__affix">{{ suffix }}</span>
    <button v-if="stepper" type="button" class="dec__step" tabindex="-1" aria-label="Increase" @click="bump(1)"><Plus /></button>
  </div>
</template>
<style scoped>
.dec { display: flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-3); }
.dec__el { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; padding: 0; }
.dec__affix { color: var(--text-subtle); font-size: var(--text-sm); }
.dec__step { display: grid; place-items: center; width: 26px; height: 26px; margin: 0 -6px; border: 0; border-radius: var(--radius-sm); background: transparent; color: var(--text-muted); cursor: pointer; }
.dec__step:hover { background: var(--surface-hover); color: var(--text); }
.dec__step svg { width: 14px; height: 14px; }
</style>
