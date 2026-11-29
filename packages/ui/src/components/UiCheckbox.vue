<script setup lang="ts">
import { Check } from 'lucide-vue-next';
const model = defineModel<boolean>({ default: false });
defineProps<{ label?: string; description?: string; disabled?: boolean }>();
</script>
<template>
  <label class="check" :class="{ disabled }">
    <input v-model="model" type="checkbox" class="sr-only" :disabled="disabled" />
    <span class="check__box" aria-hidden="true"><Check /></span>
    <span v-if="label || $slots.default" class="check__text">
      <span class="check__label"><slot>{{ label }}</slot></span>
      <span v-if="description" class="check__desc">{{ description }}</span>
    </span>
  </label>
</template>
<style scoped>
.check { display: inline-flex; align-items: flex-start; gap: var(--space-2); cursor: pointer; }
.check.disabled { opacity: 0.55; cursor: not-allowed; }
.check__box { width: 18px; height: 18px; border-radius: 5px; border: 1px solid var(--border-strong); background: var(--surface); display: grid; place-items: center; flex-shrink: 0; margin-top: 1px; transition: all var(--duration-fast) ease; color: transparent; }
.check__box svg { width: 13px; height: 13px; stroke-width: 3; transform: scale(0.6); transition: transform var(--duration-fast) var(--ease-out); }
input:checked + .check__box { background: var(--primary); border-color: var(--primary); color: var(--on-primary); }
input:checked + .check__box svg { transform: scale(1); }
input:focus-visible + .check__box { box-shadow: 0 0 0 3px var(--focus-ring); }
.check__text { display: flex; flex-direction: column; }
.check__label { font-weight: var(--weight-medium); }
.check__desc { color: var(--text-muted); font-size: var(--text-sm); }
</style>
