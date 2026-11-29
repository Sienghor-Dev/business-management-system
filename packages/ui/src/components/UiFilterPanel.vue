<script setup lang="ts">
import { ref } from 'vue';
import { SlidersHorizontal, X } from 'lucide-vue-next';
/** Toolbar row for search + filters. Collapses filters behind a toggle on small screens. */
defineProps<{ activeCount?: number }>();
const emit = defineEmits<{ clear: [] }>();
const open = ref(false);
</script>
<template>
  <div class="filters">
    <div class="filters__main"><slot name="search" /></div>
    <button type="button" class="ui-btn ui-btn--sm filters__toggle" :aria-expanded="open" @click="open = !open">
      <SlidersHorizontal /> Filters<span v-if="activeCount" class="filters__count">{{ activeCount }}</span>
    </button>
    <div class="filters__fields" :class="{ open }"><slot /></div>
    <button v-if="activeCount" type="button" class="ui-btn ui-btn--sm ui-btn--ghost" @click="emit('clear')"><X /> Clear</button>
    <div v-if="$slots.actions" class="filters__actions"><slot name="actions" /></div>
  </div>
</template>
<style scoped>
.filters { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.filters__main { flex: 1 1 260px; max-width: 420px; }
.filters__fields { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.filters__fields :deep(.ui-control) { width: auto; min-width: 150px; height: var(--control-h-sm); }
.filters__toggle { display: none; }
.filters__count { display: inline-grid; place-items: center; min-width: 18px; height: 18px; border-radius: 99px; background: var(--primary); color: var(--on-primary); font-size: 11px; padding: 0 5px; }
.filters__actions { margin-left: auto; display: flex; gap: var(--space-2); }
@media (max-width: 720px) {
  .filters__toggle { display: inline-flex; }
  .filters__fields { display: none; width: 100%; }
  .filters__fields.open { display: flex; }
  .filters__fields :deep(.ui-control) { flex: 1 1 140px; }
}
</style>
