<script setup lang="ts">
import { onBeforeUnmount, onMounted, reactive, ref } from 'vue';
import { motion } from 'motion-v';
import { useId } from '../composables/overlay';
const model = defineModel<string>({ required: true });
defineProps<{ tabs: { key: string; label: string; count?: number | string }[] }>();
const group = useId('tabs');
/** Tabs scroll sideways on narrow screens; fade the edge that has more tabs behind it. */
const el = ref<HTMLElement | null>(null);
const edges = reactive({ start: false, end: false });
function measure() {
  const t = el.value;
  if (!t) return;
  edges.start = t.scrollLeft > 2;
  edges.end = t.scrollLeft + t.clientWidth < t.scrollWidth - 2;
}
let ro: ResizeObserver | undefined;
onMounted(() => {
  measure();
  if (typeof ResizeObserver !== 'undefined' && el.value) (ro = new ResizeObserver(measure)).observe(el.value);
  // Keep the selected tab in view when it starts off-screen.
  el.value?.querySelector<HTMLElement>('.tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
});
onBeforeUnmount(() => ro?.disconnect());
</script>
<template>
  <div ref="el" class="tabs" :class="{ 'fade-start': edges.start, 'fade-end': edges.end }" role="tablist" @scroll.passive="measure">
    <button v-for="t in tabs" :key="t.key" type="button" role="tab" class="tab" :class="{ active: model === t.key }" :aria-selected="model === t.key" @click="model = t.key">
      <span class="tab__label">{{ t.label }}</span>
      <span v-if="t.count !== undefined" class="tab__count">{{ t.count }}</span>
      <motion.span v-if="model === t.key" class="tab__indicator" :layout-id="`${group}-indicator`" :transition="{ type: 'spring', stiffness: 520, damping: 40 }" />
    </button>
  </div>
</template>
<style scoped>
.tabs { display: flex; gap: var(--space-1); border-bottom: 1px solid var(--border); overflow-x: auto; scrollbar-width: none; overscroll-behavior-x: contain; --fade: 28px; }
.tabs::-webkit-scrollbar { display: none; }
.tabs.fade-end { mask-image: linear-gradient(to right, #000 calc(100% - var(--fade)), transparent); }
.tabs.fade-start { mask-image: linear-gradient(to right, transparent, #000 var(--fade)); }
.tabs.fade-start.fade-end { mask-image: linear-gradient(to right, transparent, #000 var(--fade), #000 calc(100% - var(--fade)), transparent); }
.tab { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 40px; padding: 0 var(--space-3); border: 0; background: none; color: var(--text-muted); font-weight: var(--weight-medium); cursor: pointer; white-space: nowrap; border-radius: var(--radius-sm) var(--radius-sm) 0 0; transition: color var(--duration-fast); }
@media (hover: hover) { .tab:hover { color: var(--text); } }
@media (pointer: coarse) { .tab { height: 44px; } }
.tab.active { color: var(--text); }
.tab__count { font-size: 11px; padding: 1px 7px; border-radius: 99px; background: var(--surface-sunken); color: var(--text-muted); }
.tab.active .tab__count { background: var(--primary-soft); color: var(--primary-text); }
.tab__indicator { position: absolute; left: 8px; right: 8px; bottom: -1px; height: 2px; border-radius: 2px; background: var(--primary); }
</style>
