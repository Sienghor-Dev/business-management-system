<script setup lang="ts">
import { Menu } from 'lucide-vue-next';
const emit = defineEmits<{ menu: [] }>();
</script>
<template>
  <header class="top">
    <button type="button" class="top__menu ui-btn ui-btn--ghost ui-btn--icon" aria-label="Open navigation" @click="emit('menu')"><Menu /></button>
    <div class="top__start"><slot name="start" /></div>
    <div class="top__end"><slot name="end" /></div>
  </header>
</template>
<style scoped>
.top { position: sticky; top: 0; z-index: var(--z-sticky); height: var(--topbar-h); display: flex; align-items: center; gap: var(--space-3); padding: 0 var(--space-6); background: color-mix(in srgb, var(--bg) 82%, transparent); backdrop-filter: saturate(1.6) blur(12px); border-bottom: 1px solid var(--border); }
.top__start { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-3); }
.top__end { display: flex; align-items: center; gap: var(--space-2); }
.top__menu { display: none; }
@media (max-width: 1024px) { .top { padding: 0 var(--space-4); } .top__menu { display: inline-flex; } }
</style>
