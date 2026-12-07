<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch, type Component } from 'vue';
import { AnimatePresence, motion } from 'motion-v';

export interface DropdownItem {
  label: string;
  icon?: Component;
  danger?: boolean;
  disabled?: boolean;
  divider?: boolean;
  onSelect?: () => void;
}
const props = withDefaults(defineProps<{ items?: DropdownItem[]; align?: 'left' | 'right'; width?: string }>(), { items: () => [], align: 'right', width: '220px' });
const open = ref(false);
/** Horizontal nudge (px) that keeps the menu on screen when its anchor sits near an edge (phones). */
const shift = ref(0);
const root = ref<HTMLElement | null>(null);
const menuRef = ref<unknown>(null);
// motion.div refs are component instances; resolve the element for focus handling.
const menu = { get value(): HTMLElement | null { const v = menuRef.value as { $el?: unknown } | null; return v instanceof HTMLElement ? v : v?.$el instanceof HTMLElement ? v.$el : null; } };
const onDoc = (e: MouseEvent) => {
  if (root.value && !root.value.contains(e.target as Node)) open.value = false;
};
watch(open, async (v) => {
  if (v) {
    document.addEventListener('mousedown', onDoc);
    shift.value = 0;
    await nextTick();
    // Measure from the anchor and the menu's unscaled width (it starts its entrance slightly scaled down).
    const anchor = root.value?.getBoundingClientRect();
    const w = menu.value?.offsetWidth ?? 0;
    if (anchor && w) {
      const edge = 8;
      const left = props.align === 'right' ? anchor.right - w : anchor.left;
      if (left < edge) shift.value = edge - left;
      else if (left + w > window.innerWidth - edge) shift.value = window.innerWidth - edge - (left + w);
    }
    menu.value?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus();
  } else document.removeEventListener('mousedown', onDoc);
});
onBeforeUnmount(() => document.removeEventListener('mousedown', onDoc));
function onKey(e: KeyboardEvent) {
  const items = [...(menu.value?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
  if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
  if (e.key === 'Escape' || e.key === 'Tab') open.value = false;
}
function select(item: DropdownItem) {
  if (item.disabled) return;
  open.value = false;
  item.onSelect?.();
}
defineExpose({ close: () => (open.value = false) });
</script>
<template>
  <div ref="root" class="dd" @keydown="onKey">
    <slot name="trigger" :open="open" :toggle="() => (open = !open)" />
    <AnimatePresence>
      <motion.div
        v-if="open"
        ref="menuRef"
        class="dd__menu"
        :class="`dd__menu--${align}`"
        :style="{ width, maxWidth: 'calc(100vw - 16px)', [align === 'right' ? 'right' : 'left']: `${align === 'right' ? -shift : shift}px` }"
        role="menu"
        :initial="{ opacity: 0, y: -6, scale: 0.96 }"
        :animate="{ opacity: 1, y: 0, scale: 1 }"
        :exit="{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.1 } }"
        :transition="{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }"
      >
        <slot :close="() => (open = false)">
          <template v-for="(item, i) in items" :key="i">
            <hr v-if="item.divider" class="dd__divider" />
            <button v-else type="button" role="menuitem" class="dd__item" :class="{ danger: item.danger }" :disabled="item.disabled" @click="select(item)">
              <component :is="item.icon" v-if="item.icon" aria-hidden="true" />{{ item.label }}
            </button>
          </template>
        </slot>
      </motion.div>
    </AnimatePresence>
  </div>
</template>
<style scoped>
.dd { position: relative; display: inline-flex; }
.dd__menu { position: absolute; top: calc(100% + 6px); z-index: var(--z-dropdown); max-height: min(70vh, 520px); overflow-y: auto; padding: 6px; background: var(--surface-raised); border: 1px solid var(--border); border-radius: var(--radius-lg); box-shadow: var(--shadow-lg); }
.dd__menu--right { right: 0; transform-origin: top right; }
.dd__menu--left { left: 0; transform-origin: top left; }
.dd__item, :deep(.dd__item) { display: flex; align-items: center; gap: var(--space-2); width: 100%; padding: 8px 10px; border: 0; border-radius: var(--radius-md); background: none; text-align: left; cursor: pointer; color: var(--text); text-decoration: none; }
.dd__item, :deep(.dd__item) { transition: background-color var(--duration-fast); }
.dd__item:hover:not(:disabled), .dd__item:focus-visible, :deep(.dd__item:hover), :deep(.dd__item:focus-visible) { background: var(--surface-hover); outline: none; box-shadow: none; }
@media (pointer: coarse) { .dd__item, :deep(.dd__item) { min-height: 44px; } }
.dd__item:disabled { opacity: 0.5; cursor: not-allowed; }
.dd__item.danger { color: var(--danger-text); }
.dd__item svg { width: 16px; height: 16px; color: var(--text-muted); }
.dd__divider { border: 0; height: 1px; background: var(--border); margin: 6px 0; }
</style>
