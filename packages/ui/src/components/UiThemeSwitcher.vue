<script setup lang="ts">
import { Monitor, Moon, Sun } from 'lucide-vue-next';
const model = defineModel<'light' | 'dark' | 'system'>({ required: true });
const options = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
] as const;
</script>
<template>
  <div class="seg" role="radiogroup" aria-label="Color mode">
    <button v-for="o in options" :key="o.value" type="button" role="radio" class="seg__btn" :class="{ active: model === o.value }" :aria-checked="model === o.value" @click="model = o.value">
      <component :is="o.icon" aria-hidden="true" /><span>{{ o.label }}</span>
    </button>
  </div>
</template>
<style scoped>
.seg { display: inline-flex; padding: 3px; gap: 2px; border-radius: var(--radius-md); background: var(--surface-sunken); border: 1px solid var(--border); }
.seg__btn { display: inline-flex; align-items: center; gap: 6px; height: 30px; padding: 0 10px; border: 0; border-radius: calc(var(--radius-md) - 2px); background: transparent; color: var(--text-muted); cursor: pointer; font-size: var(--text-sm); font-weight: var(--weight-medium); transition: background-color var(--duration-normal), color var(--duration-normal), box-shadow var(--duration-normal); }
.seg__btn:active { transform: scale(0.96); }
@media (pointer: coarse) { .seg__btn { height: 36px; padding: 0 12px; } }
.seg__btn svg { width: 14px; height: 14px; }
.seg__btn.active { background: var(--surface); color: var(--text); box-shadow: var(--shadow-sm); }
</style>
