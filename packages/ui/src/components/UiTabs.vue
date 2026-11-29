<script setup lang="ts">
import { motion } from 'motion-v';
import { useId } from '../composables/overlay';
const model = defineModel<string>({ required: true });
defineProps<{ tabs: { key: string; label: string; count?: number | string }[] }>();
const group = useId('tabs');
</script>
<template>
  <div class="tabs" role="tablist">
    <button v-for="t in tabs" :key="t.key" type="button" role="tab" class="tab" :class="{ active: model === t.key }" :aria-selected="model === t.key" @click="model = t.key">
      <span class="tab__label">{{ t.label }}</span>
      <span v-if="t.count !== undefined" class="tab__count">{{ t.count }}</span>
      <motion.span v-if="model === t.key" class="tab__indicator" :layout-id="`${group}-indicator`" :transition="{ type: 'spring', stiffness: 520, damping: 40 }" />
    </button>
  </div>
</template>
<style scoped>
.tabs { display: flex; gap: var(--space-1); border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; }
.tab { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 40px; padding: 0 var(--space-3); border: 0; background: none; color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; white-space: nowrap; border-radius: var(--radius-sm) var(--radius-sm) 0 0; transition: color var(--duration-fast); }
.tab:hover { color: var(--text); }
.tab.active { color: var(--text); }
.tab__count { font-size: 11px; padding: 1px 7px; border-radius: 99px; background: var(--surface-sunken); color: var(--text-muted); }
.tab.active .tab__count { background: var(--primary-soft); color: var(--primary-text); }
.tab__indicator { position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--primary); }
</style>
