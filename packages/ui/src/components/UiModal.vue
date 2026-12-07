<script setup lang="ts">
import { ref, toRef } from 'vue';
import { AnimatePresence, motion } from 'motion-v';
import { X } from 'lucide-vue-next';
import { useOverlay, useId } from '../composables/overlay';
import { PHONE_QUERY, useMediaQuery } from '../composables/media';

const open = defineModel<boolean>('open', { required: true });
const props = withDefaults(defineProps<{ title: string; description?: string; size?: 'sm' | 'md' | 'lg' | 'xl'; persistent?: boolean; /** Above every other dialog and drawer (confirmations). */ elevated?: boolean }>(), { size: 'md' });
const panel = ref<HTMLElement | null>(null);
const titleId = useId('modal');
const close = () => {
  if (!props.persistent) open.value = false;
};
useOverlay(toRef(open), panel, close);
// Phones get a bottom sheet that slides up; larger screens a centered dialog that settles in.
const sheet = useMediaQuery(PHONE_QUERY);
</script>
<template>
  <Teleport to="body">
    <AnimatePresence>
      <div v-if="open" class="modal-root" :class="{ 'modal-root--elevated': elevated }">
        <motion.div class="modal-overlay" :initial="{ opacity: 0 }" :animate="{ opacity: 1 }" :exit="{ opacity: 0 }" :transition="{ duration: 0.2 }" @click="close" />
        <motion.div
          ref="panel"
          class="modal"
          :class="`modal--${size}`"
          role="dialog"
          aria-modal="true"
          :aria-labelledby="titleId"
          tabindex="-1"
          :initial="sheet ? { y: '100%' } : { opacity: 0, y: 14, scale: 0.97 }"
          :animate="sheet ? { y: 0 } : { opacity: 1, y: 0, scale: 1 }"
          :exit="sheet ? { y: '100%', transition: { duration: 0.2, ease: [0.4, 0, 1, 1] } } : { opacity: 0, y: 8, scale: 0.98, transition: { duration: 0.14 } }"
          :transition="sheet ? { duration: 0.34, ease: [0.16, 1, 0.3, 1] } : { type: 'spring', stiffness: 420, damping: 32, mass: 0.8 }"
        >
          <span v-if="sheet" class="modal__grab" aria-hidden="true" />
          <header class="modal__head">
            <div>
              <h2 :id="titleId" class="modal__title">{{ title }}</h2>
              <p v-if="description" class="modal__desc">{{ description }}</p>
            </div>
            <button type="button" class="ui-btn ui-btn--ghost ui-btn--icon ui-btn--sm" aria-label="Close" @click="open = false"><X /></button>
          </header>
          <div class="modal__body"><slot /></div>
          <footer v-if="$slots.footer" class="modal__foot"><slot name="footer" /></footer>
        </motion.div>
      </div>
    </AnimatePresence>
  </Teleport>
</template>
<style scoped>
.modal-root--elevated { z-index: calc(var(--z-modal) + 10) !important; }
.modal-root { position: fixed; inset: 0; z-index: var(--z-modal); display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; padding: var(--space-4); }
.modal-overlay { position: absolute; inset: 0; background: var(--overlay); backdrop-filter: blur(3px); }
.modal { position: relative; width: 100%; min-width: 0; max-height: calc(100vh - 32px); max-height: calc(100dvh - 32px); display: flex; flex-direction: column; background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--radius-xl); box-shadow: var(--shadow-lg); outline: none; }
.modal--sm { max-width: 420px; }
.modal--md { max-width: 560px; }
.modal--lg { max-width: 760px; }
.modal--xl { max-width: 1040px; }
.modal__head { display: flex; justify-content: space-between; gap: var(--space-4); padding: var(--space-5) var(--space-6) var(--space-3); }
.modal__title { font-size: var(--text-lg); }
.modal__desc { margin-top: 4px; color: var(--text-muted); }
.modal__body { padding: var(--space-2) var(--space-6) var(--space-5); overflow-y: auto; min-width: 0; }
.modal__foot { display: flex; justify-content: flex-end; gap: var(--space-2); padding: var(--space-4) var(--space-6); border-top: 1px solid var(--border); background: var(--surface-sunken); border-radius: 0 0 var(--radius-xl) var(--radius-xl); }
.modal__grab { display: block; width: 36px; height: 4px; margin: 8px auto 0; border-radius: 99px; background: var(--border-strong); flex-shrink: 0; }
@media (max-width: 720px) {
  .modal-root { align-items: end; padding: 0; }
  .modal { max-width: none; border-radius: 20px 20px 0 0; border-bottom: 0; max-height: 92vh; max-height: 92dvh; }
  .modal__head { padding: var(--space-3) var(--space-5) var(--space-3); }
  .modal__body { padding: var(--space-2) var(--space-5) calc(var(--space-5) + env(safe-area-inset-bottom)); overscroll-behavior: contain; }
  /* Thumb-friendly footer: actions fill the width and clear the home indicator. */
  .modal__foot { border-radius: 0; flex-wrap: wrap; padding: var(--space-3) var(--space-4) calc(var(--space-3) + env(safe-area-inset-bottom)); }
  .modal__body:has(+ .modal__foot) { padding-bottom: var(--space-5); }
  .modal__foot > :deep(*) { flex: 1 1 0; min-width: max-content; }
}
</style>
