<script setup lang="ts">
import { Menu } from 'lucide-vue-next';
/** `title` names the current page where the sidebar can't (phones and the tablet rail). */
defineProps<{ title?: string }>();
const emit = defineEmits<{ menu: [] }>();
</script>
<template>
  <header class="top">
    <button type="button" class="top__menu ui-btn ui-btn--ghost ui-btn--icon" aria-label="Open navigation" @click="emit('menu')"><Menu /></button>
    <Transition name="top-title" mode="out-in">
      <span v-if="title" :key="title" class="top__title">{{ title }}</span>
    </Transition>
    <div class="top__start"><slot name="start" /></div>
    <div class="top__end"><slot name="end" /></div>
  </header>
</template>
<style scoped>
.top { position: sticky; top: 0; z-index: var(--z-sticky); height: calc(var(--topbar-h) + env(safe-area-inset-top)); display: flex; align-items: center; gap: var(--space-3); padding: env(safe-area-inset-top) calc(var(--space-6) + env(safe-area-inset-right)) 0 var(--space-6); background: color-mix(in srgb, var(--bg) 78%, transparent); backdrop-filter: saturate(1.8) blur(14px); -webkit-backdrop-filter: saturate(1.8) blur(14px); border-bottom: 1px solid color-mix(in srgb, var(--border) 80%, transparent); }
.top__start { flex: 1; min-width: 0; display: flex; align-items: center; gap: var(--space-3); }
.top__end { display: flex; align-items: center; gap: var(--space-1); }
.top__menu { display: none; margin-left: calc(var(--space-2) * -1); }
.top__title { display: none; font-weight: var(--weight-semibold); font-size: var(--text-md); letter-spacing: -0.01em; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
.top-title-enter-active, .top-title-leave-active { transition: opacity var(--duration-normal) ease, transform var(--duration-normal) var(--ease-out); }
.top-title-enter-from { opacity: 0; transform: translateY(4px); }
.top-title-leave-to { opacity: 0; transform: translateY(-4px); }
@media (max-width: 1024px) {
  .top { padding-left: var(--space-5); padding-right: calc(var(--space-4) + env(safe-area-inset-right)); }
  .top__title { display: block; flex-shrink: 1; }
  /* The page title takes the room; the business switcher and pills stay for wider screens. */
  .top__start { flex: 0 1 auto; }
  .top__end { margin-left: auto; }
}
@media (max-width: 720px) {
  .top { padding-left: calc(var(--space-4) + env(safe-area-inset-left)); gap: var(--space-2); }
  .top__menu { display: inline-flex; }
}
</style>
