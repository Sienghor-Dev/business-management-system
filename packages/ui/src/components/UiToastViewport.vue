<script setup lang="ts">
import { AnimatePresence, motion } from 'motion-v';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-vue-next';
import { toastState, useToast } from '../composables/toast';
const icons = { success: CheckCircle2, error: XCircle, info: Info, warning: AlertTriangle };
const { dismiss } = useToast();
</script>
<template>
  <Teleport to="body">
    <div class="toasts" role="region" aria-live="polite" aria-label="Notifications">
      <AnimatePresence>
        <motion.div
          v-for="t in toastState.toasts"
          :key="t.id"
          layout
          class="toast"
          :class="`toast--${t.tone}`"
          :role="t.tone === 'error' ? 'alert' : 'status'"
          :initial="{ opacity: 0, y: 16, scale: 0.96 }"
          :animate="{ opacity: 1, y: 0, scale: 1 }"
          :exit="{ opacity: 0, x: 24, transition: { duration: 0.16 } }"
          :transition="{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }"
        >
          <component :is="icons[t.tone]" class="toast__icon" aria-hidden="true" />
          <div class="toast__body">
            <p class="toast__title">{{ t.title }}</p>
            <p v-if="t.description" class="toast__desc">{{ t.description }}</p>
          </div>
          <button type="button" class="toast__close" aria-label="Dismiss" @click="dismiss(t.id)"><X /></button>
        </motion.div>
      </AnimatePresence>
    </div>
  </Teleport>
</template>
<style scoped>
.toasts { position: fixed; right: var(--space-5); bottom: var(--space-5); z-index: var(--z-toast); display: flex; flex-direction: column; gap: var(--space-2); width: min(380px, calc(100vw - 32px)); pointer-events: none; }
.toast { pointer-events: auto; display: flex; gap: var(--space-3); align-items: flex-start; padding: var(--space-3) var(--space-4); border-radius: var(--radius-lg); background: var(--surface-raised); border: 1px solid var(--border); box-shadow: var(--shadow-lg); }
.toast__icon { width: 18px; height: 18px; flex-shrink: 0; margin-top: 1px; }
.toast--success .toast__icon { color: var(--success); }
.toast--error .toast__icon { color: var(--danger); }
.toast--warning .toast__icon { color: var(--warning); }
.toast--info .toast__icon { color: var(--info); }
.toast__body { flex: 1; min-width: 0; }
.toast__title { font-weight: var(--weight-semibold); }
.toast__desc { color: var(--text-muted); font-size: var(--text-sm); margin-top: 2px; word-break: break-word; }
.toast__close { border: 0; background: none; color: var(--text-subtle); cursor: pointer; padding: 2px; border-radius: 4px; }
.toast__close svg { width: 14px; height: 14px; }
/* Phones: drawers, dialogs and the POS keep their main buttons at the bottom, so toasts go to the top. */
@media (max-width: 640px) { .toasts { left: 12px; right: 12px; top: calc(12px + env(safe-area-inset-top)); bottom: auto; width: auto; } }
</style>
