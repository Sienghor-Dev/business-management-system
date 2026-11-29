<script setup lang="ts">
import type { Component } from 'vue';
import { Lock, PanelLeftClose, PanelLeftOpen } from 'lucide-vue-next';
import { useUiConfig } from '../composables/config';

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
const isActive = (item: NavItem) => (item.exact ? props.activePath === item.to : props.activePath === item.to || props.activePath.startsWith(`${item.to}/`));
</script>
<template>
  <div v-if="mobileOpen" class="sb-scrim" @click="emit('update:mobileOpen', false)" />
  <aside class="sb" :class="{ collapsed, 'mobile-open': mobileOpen }" aria-label="Main navigation">
    <div class="sb__brand"><slot name="brand" :collapsed="collapsed" /></div>
    <nav class="sb__nav">
      <div v-for="(section, si) in sections" :key="si" class="sb__section">
        <p v-if="section.label && !collapsed" class="sb__section-label">{{ section.label }}</p>
        <component
          :is="ui.linkComponent"
          v-for="item in section.items"
          :key="item.to"
          :to="item.to"
          :href="item.to"
          class="sb__item"
          :class="{ active: isActive(item), locked: item.locked }"
          :aria-current="isActive(item) ? 'page' : undefined"
          :title="collapsed ? item.label : undefined"
          @click="emit('update:mobileOpen', false)"
        >
          <component :is="item.icon" class="sb__icon" aria-hidden="true" />
          <span class="sb__label">{{ item.label }}</span>
          <Lock v-if="item.locked" class="sb__lock" aria-label="Upgrade required" />
          <span v-else-if="item.badge" class="sb__badge">{{ item.badge }}</span>
        </component>
      </div>
    </nav>
    <div class="sb__foot">
      <slot name="footer" :collapsed="collapsed" />
      <button type="button" class="sb__collapse" :aria-label="collapsed ? 'Expand sidebar' : 'Collapse sidebar'" @click="emit('update:collapsed', !collapsed)">
        <PanelLeftOpen v-if="collapsed" /><PanelLeftClose v-else />
      </button>
    </div>
  </aside>
</template>
<style scoped>
.sb { position: fixed; inset: 0 auto 0 0; z-index: var(--z-sidebar); width: var(--sidebar-w); display: flex; flex-direction: column; background: var(--surface); border-right: 1px solid var(--border); transition: width var(--duration-slow) var(--ease-out), transform var(--duration-slow) var(--ease-out); }
.sb.collapsed { width: var(--sidebar-w-collapsed); }
.sb__brand { height: var(--topbar-h); display: flex; align-items: center; padding: 0 var(--space-4); border-bottom: 1px solid var(--border); overflow: hidden; }
.sb__nav { flex: 1; overflow-y: auto; overflow-x: hidden; padding: var(--space-3); scrollbar-width: thin; }
.sb__section + .sb__section { margin-top: var(--space-4); }
.sb__section-label { padding: 0 var(--space-3); margin-bottom: 6px; font-size: 11px; font-weight: var(--weight-semibold); text-transform: uppercase; letter-spacing: 0.06em; color: var(--text-subtle); white-space: nowrap; }
.sb__item { position: relative; display: flex; align-items: center; gap: var(--space-3); height: 38px; padding: 0 var(--space-3); border-radius: var(--radius-md); color: var(--text-muted); font-weight: var(--weight-medium); text-decoration: none !important; white-space: nowrap; transition: background-color var(--duration-fast), color var(--duration-fast); }
.sb__item:hover { background: var(--surface-hover); color: var(--text); }
.sb__item.active { background: var(--primary-soft); color: var(--primary-text); }
.sb__item.active::before { content: ''; position: absolute; left: -12px; top: 8px; bottom: 8px; width: 3px; border-radius: 0 3px 3px 0; background: var(--primary); }
.sb__item.locked { opacity: 0.72; }
.sb__icon { width: 18px; height: 18px; flex-shrink: 0; }
.sb__label { flex: 1; overflow: hidden; text-overflow: ellipsis; transition: opacity var(--duration-normal); }
.sb__lock { width: 14px; height: 14px; color: var(--text-subtle); }
.sb__badge { min-width: 20px; height: 20px; padding: 0 6px; border-radius: 99px; background: var(--danger); color: #fff; font-size: 11px; display: grid; place-items: center; }
.collapsed .sb__label, .collapsed .sb__badge, .collapsed .sb__lock { opacity: 0; width: 0; }
.collapsed .sb__item { justify-content: center; padding: 0; }
.sb__foot { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-3); border-top: 1px solid var(--border); }
.collapsed .sb__foot { flex-direction: column; }
.sb__collapse { margin-left: auto; display: grid; place-items: center; width: 32px; height: 32px; border: 0; border-radius: var(--radius-md); background: none; color: var(--text-subtle); cursor: pointer; }
.sb__collapse:hover { background: var(--surface-hover); color: var(--text); }
.sb__collapse svg { width: 18px; height: 18px; }
.sb-scrim { display: none; }
@media (max-width: 1024px) {
  .sb, .sb.collapsed { width: 280px; transform: translateX(-100%); box-shadow: var(--shadow-lg); }
  .sb.mobile-open { transform: none; }
  .collapsed .sb__label { opacity: 1; width: auto; }
  .collapsed .sb__item { justify-content: flex-start; padding: 0 var(--space-3); }
  .sb__collapse { display: none; }
  .sb-scrim { display: block; position: fixed; inset: 0; z-index: calc(var(--z-sidebar) - 1); background: var(--overlay); }
}
</style>
