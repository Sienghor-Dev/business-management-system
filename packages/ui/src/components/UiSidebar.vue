<script setup lang="ts">
import { computed, watch, type Component } from 'vue';
import { motion } from 'motion-v';
import { Lock, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next';
import { useUiConfig } from '../composables/config';
import { PHONE_QUERY, TABLET_QUERY, useMediaQuery } from '../composables/media';
import { useId } from '../composables/overlay';

export interface NavItem {
  label: string;
  to: string;
  icon: Component;
  /** Module not purchased: link goes to an upgrade page. */
  locked?: boolean;
  badge?: string | number;
  exact?: boolean;
}
export interface NavSection {
  label?: string;
  items: NavItem[];
}
const props = defineProps<{ sections: NavSection[]; activePath: string; collapsed?: boolean; mobileOpen?: boolean }>();
const emit = defineEmits<{ 'update:collapsed': [boolean]; 'update:mobileOpen': [boolean] }>();
const ui = useUiConfig();
const pill = useId('sb-pill');
const matches = (item: NavItem) => (item.exact ? props.activePath === item.to : props.activePath === item.to || props.activePath.startsWith(`${item.to}/`));
/** The most specific item wins: /sales/offline-review highlights "Offline review", not also "Sales history". */
const isActive = (item: NavItem) =>
  matches(item) && !props.sections.some((s) => s.items.some((o) => o !== item && o.to.length > item.to.length && matches(o)));

/**
 * Phones: an off-canvas drawer. Tablets: an icon rail that expands over the page. Desktop: the
 * full sidebar, collapsible to the rail by preference.
 */
const phone = useMediaQuery(PHONE_QUERY);
const tablet = useMediaQuery(TABLET_QUERY);
const rail = computed(() => (phone.value ? false : tablet.value ? !props.mobileOpen : !!props.collapsed));
const overlay = computed(() => (phone.value || tablet.value) && !!props.mobileOpen);
const toggle = () => (tablet.value ? emit('update:mobileOpen', !props.mobileOpen) : emit('update:collapsed', !props.collapsed));
const close = () => emit('update:mobileOpen', false);
// Rotating a tablet or resizing a window must not leave the drawer open over a layout that no longer has one.
watch([phone, tablet], close);
</script>
<template>
  <Transition name="sb-scrim">
    <div v-if="overlay" class="sb-scrim" @click="close" />
  </Transition>
  <aside class="sb" :class="{ collapsed: rail, 'mobile-open': mobileOpen, overlay }" aria-label="Main navigation" @keydown.esc="close">
    <div class="sb__brand"><slot name="brand" :collapsed="rail" /></div>
    <nav class="sb__nav">
      <div v-for="(section, si) in sections" :key="si" class="sb__section">
        <p v-if="section.label" class="sb__section-label"><span>{{ section.label }}</span></p>
        <component
          :is="ui.linkComponent"
          v-for="item in section.items"
          :key="item.to"
          :to="item.to"
          :href="item.to"
          class="sb__item"
          :class="{ active: isActive(item), locked: item.locked }"
          :aria-current="isActive(item) ? 'page' : undefined"
          :title="rail ? item.label : undefined"
          @click="close"
        >
          <motion.span v-if="isActive(item)" class="sb__pill" :layout-id="pill" :transition="{ type: 'spring', stiffness: 500, damping: 40 }" aria-hidden="true" />
          <component :is="item.icon" class="sb__icon" aria-hidden="true" />
          <span class="sb__label">{{ item.label }}</span>
          <Lock v-if="item.locked" class="sb__lock" aria-label="Upgrade required" />
          <span v-else-if="item.badge" class="sb__badge">{{ item.badge }}</span>
        </component>
      </div>
    </nav>
    <div class="sb__foot">
      <slot name="footer" :collapsed="rail" />
      <button type="button" class="sb__collapse" :aria-label="rail ? 'Expand sidebar' : 'Collapse sidebar'" :aria-expanded="!rail" @click="toggle">
        <PanelLeftOpen v-if="rail" /><PanelLeftClose v-else />
      </button>
    </div>
  </aside>
</template>
<style scoped>
.sb { position: fixed; inset: 0 auto 0 0; z-index: var(--z-sidebar); width: var(--sidebar-w); display: flex; flex-direction: column; padding-left: env(safe-area-inset-left); background: var(--surface); border-right: 1px solid var(--border); transition: width var(--duration-slow) var(--ease-out), transform var(--duration-slow) var(--ease-out), box-shadow var(--duration-slow); }
.sb.collapsed { width: var(--sidebar-w-collapsed); }
.sb__brand { height: var(--topbar-h); flex-shrink: 0; display: flex; align-items: center; padding: 0 var(--space-4); border-bottom: 1px solid var(--border); overflow: hidden; }
.sb__nav { flex: 1; overflow-y: auto; overflow-x: hidden; padding: var(--space-3); overscroll-behavior: contain; }
.sb__section + .sb__section { margin-top: var(--space-4); }
.sb__section-label { position: relative; height: 18px; padding: 0 var(--space-3); margin-bottom: 6px; font-size: 11px; font-weight: var(--weight-semibold); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-subtle); white-space: nowrap; }
.sb__section-label span { transition: opacity var(--duration-normal); }
/* In the rail, section titles become a thin divider instead of disappearing (keeps the groups readable). */
.sb__section-label::after { content: ''; position: absolute; left: 50%; top: 50%; width: 20px; height: 1px; margin-left: -10px; background: var(--border-strong); opacity: 0; transition: opacity var(--duration-normal); }
.collapsed .sb__section-label span { opacity: 0; }
.collapsed .sb__section-label::after { opacity: 1; }
.sb__item { position: relative; display: flex; align-items: center; gap: var(--space-3); height: 38px; padding: 0 var(--space-3); border-radius: var(--radius-md); color: var(--text-muted); font-weight: var(--weight-medium); text-decoration: none !important; white-space: nowrap; transition: background-color var(--duration-fast), color var(--duration-fast); }
.sb__item > :not(.sb__pill) { position: relative; }
@media (hover: hover) { .sb__item:hover { background: var(--surface-hover); color: var(--text); } }
.sb__item:active { transform: scale(0.98); }
.sb__item.active { color: var(--primary-text); }
.sb__item.active:hover { background: transparent; }
/* The active pill glides between items (shared layout animation). */
.sb__pill { position: absolute; inset: 0; border-radius: inherit; background: var(--primary-soft); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--primary-soft-border) 60%, transparent); }
.sb__pill::before { content: ''; position: absolute; left: -12px; top: 9px; bottom: 9px; width: 3px; border-radius: 0 3px 3px 0; background: var(--primary); }
.sb__item.locked { opacity: 0.72; }
.sb__icon { width: 18px; height: 18px; flex-shrink: 0; transition: transform var(--duration-normal) var(--ease-spring); }
@media (hover: hover) { .sb__item:hover .sb__icon { transform: scale(1.08); } }
.sb__label { flex: 1; overflow: hidden; text-overflow: ellipsis; transition: opacity var(--duration-normal); }
.sb__lock { width: 14px; height: 14px; color: var(--text-subtle); }
.sb__badge { min-width: 20px; height: 20px; padding: 0 6px; border-radius: 99px; background: var(--danger); color: #fff; font-size: 11px; display: grid; place-items: center; }
.collapsed .sb__label, .collapsed .sb__badge, .collapsed .sb__lock { opacity: 0; width: 0; flex: 0; }
.collapsed .sb__item { justify-content: center; padding: 0; gap: 0; }
.collapsed .sb__pill::before { left: -12px; }
.sb__foot { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3); padding-bottom: calc(var(--space-3) + env(safe-area-inset-bottom)); border-top: 1px solid var(--border); }
.collapsed .sb__foot { flex-direction: column; }
.sb__collapse { margin-left: auto; display: grid; place-items: center; width: 32px; height: 32px; flex-shrink: 0; border: 0; border-radius: var(--radius-md); background: none; color: var(--text-subtle); cursor: pointer; transition: background-color var(--duration-fast), color var(--duration-fast); }
.collapsed .sb__collapse { margin: 0; }
@media (hover: hover) { .sb__collapse:hover { background: var(--surface-hover); color: var(--text); } }
.sb__collapse svg { width: 18px; height: 18px; }
.sb-scrim { position: fixed; inset: 0; z-index: calc(var(--z-sidebar) - 1); background: var(--overlay); backdrop-filter: blur(2px); }
.sb-scrim-enter-active, .sb-scrim-leave-active { transition: opacity var(--duration-slow) var(--ease-out); }
.sb-scrim-enter-from, .sb-scrim-leave-to { opacity: 0; }
/* Tablets: the rail expands over the page instead of pushing it. */
.sb.overlay { width: 280px; box-shadow: var(--shadow-lg); }
/* Phones: off-canvas. */
@media (max-width: 720px) {
  .sb { width: min(300px, 86vw); transform: translateX(-100%); }
  .sb.mobile-open { transform: none; box-shadow: var(--shadow-lg); }
  .sb__collapse { display: none; }
}
</style>
