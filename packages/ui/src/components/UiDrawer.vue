<script setup lang="ts">
import { ref, toRef } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { X } from 'lucide-vue-next';
import { useOverlay, useId } from '../composables/overlay';

const open = defineModel<boolean>('open', { required: true });
withDefaults(defineProps<{ title: string; description?: string; width?: string; side?: 'right' | 'left' }>(), { width: '480px', side: 'right' });
const panel = ref<HTMLElement | null>(null);
const titleId = useId('drawer');
useOverlay(toRef(open), panel, () => (open.value = false));
</script>
<template>
  <Teleport to="body">
    <AnimatePresence>
      <div v-if="open" class="drawer-root" :class="`drawer-root--${side}`">
        <motion.div class="drawer-overlay" :initial="{ opacity: 0 }" :animate="{ opacity: 1 }" :exit="{ opacity: 0 }" :transition="{ duration: 0.2 }" @click="open = false" />
        <motion.aside
          ref="panel"
          class="drawer"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          :style="{ width }"
          :initial="{ x: side === 'right' ? '100%' : '-100%' }"
          :animate="{ x: 0 }"
          :exit="{ x: side === 'right' ? '100%' : '-100%' }"
          :transition="{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }"
        >
          <header class="drawer__head">
            <div>
              <h2 :id="titleId" class="drawer__title">{{ title }}</h2>
              <p v-if="description" class="drawer__desc">{{ description }}</p>
            </div>
            <button type="button" class="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label="Close" @click="open = false"><X /></button>
          </header>
          <div class="drawer__body"><slot /></div>
          <footer v-if="$slots.footer" class="drawer__foot"><slot name="footer" /></footer>
        </motion.aside>
      </div>
    </AnimatePresence>
  </Teleport>
</template>
<style scoped>
.drawer-root { position: fixed; inset: 0; z-index: var(--z-modal); display: flex; justify-content: flex-end; }
.drawer-root--left { justify-content: flex-start; }
.drawer-overlay { position: absolute; inset: 0; background: var(--overlay); backdrop-filter: blur(2px); }
.drawer { position: relative; max-width: 100vw; height: 100%; padding-right: env(safe-area-inset-right); display: flex; flex-direction: column; background: var(--surface-raised); border-left: 1px solid var(--border); box-shadow: var(--shadow-lg); outline: none; }
.drawer__head { display: flex; justify-content: space-between; gap: var(--space-4); padding: calc(var(--space-5) + env(safe-area-inset-top)) var(--space-6) var(--space-5); border-bottom: 1px solid var(--border); }
.drawer__title { font-size: var(--text-lg); }
.drawer__desc { margin-top: 4px; color: var(--text-muted); }
.drawer__body { flex: 1; overflow-y: auto; overscroll-behavior: contain; padding: var(--space-5) var(--space-6) calc(var(--space-5) + env(safe-area-inset-bottom)); }
.drawer__body:has(+ .drawer__foot) { padding-bottom: var(--space-5); }
.drawer__foot { display: flex; justify-content: flex-end; gap: var(--space-2); padding: var(--space-4) var(--space-6) calc(var(--space-4) + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); background: var(--surface-sunken); }
@media (max-width: 720px) {
  .drawer { width: 100vw !important; border-left: 0; }
  .drawer__head, .drawer__body { padding-left: var(--space-4); padding-right: var(--space-4); }
  .drawer__foot { padding-left: var(--space-4); padding-right: var(--space-4); }
  .drawer__foot > :deep(*) { flex: 1 1 0; min-width: max-content; }
}
</style>
