<script setup lang="ts">
import type { Component } from 'vue';
import { useUiConfig } from '../composables/config';
import UiAnimatedNumber from './UiAnimatedNumber.vue';
import UiSkeleton from './UiSkeleton.vue';

withDefaults(
  defineProps<{
    label: string;
    value?: number | null;
    display?: string;
    format?: (n: number) => string;
    hint?: string;
    icon?: Component;
    tone?: 'primary' | 'success' | 'warning' | 'danger' | 'info' | 'neutral';
    loading?: boolean;
    to?: string;
  }>(),
  { tone: 'primary' },
);
const ui = useUiConfig();
</script>
<template>
  <component :is="to ? ui.linkComponent : 'div'" :to="to" :href="to" class="ui-card metric" :class="[`metric--${tone}`, { 'metric--link': to }]">
    <div class="metric__top">
      <span class="metric__label">{{ label }}</span>
      <span v-if="icon" class="metric__icon" aria-hidden="true"><component :is="icon" /></span>
    </div>
    <div class="metric__value">
      <UiSkeleton v-if="loading" width="60%" height="28px" />
      <template v-else-if="display !== undefined">{{ display }}</template>
      <UiAnimatedNumber v-else :value="value ?? 0" :format="format" />
    </div>
    <p v-if="hint || $slots.hint" class="metric__hint"><slot name="hint">{{ hint }}</slot></p>
  </component>
</template>
<style scoped>
.metric { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4) var(--space-5); color: inherit; text-decoration: none !important; position: relative; overflow: hidden; transition: transform var(--duration-normal) var(--ease-out), box-shadow var(--duration-normal) var(--ease-out), border-color var(--duration-normal); }
@media (hover: hover) { .metric--link:hover { transform: translateY(-2px); box-shadow: var(--shadow-md); border-color: var(--border-strong); } }
.metric--link:active { transform: scale(0.98); transition-duration: 80ms; }
@media (hover: hover) { .metric--link:hover .metric__icon { transform: scale(1.08) rotate(-4deg); } }
.metric__top { display: flex; align-items: center; justify-content: space-between; }
.metric__label { color: var(--text-muted); font-size: var(--text-sm); font-weight: var(--weight-medium); }
.metric__icon { width: 34px; height: 34px; border-radius: var(--radius-md); display: grid; place-items: center; background: var(--tone-soft); color: var(--tone-fg); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone-fg) 14%, transparent); transition: transform var(--duration-slow) var(--ease-spring); }
.metric__icon :deep(svg) { width: 18px; height: 18px; }
.metric__value { font-size: var(--text-2xl); font-weight: var(--weight-bold); letter-spacing: -0.02em; min-height: 36px; display: flex; align-items: center; }
.metric__hint { color: var(--text-subtle); font-size: var(--text-sm); }
@media (max-width: 720px) {
  .metric { padding: var(--space-3) var(--space-4); }
  .metric__value { font-size: var(--text-xl); min-height: 30px; }
  .metric__icon { width: 28px; height: 28px; }
  .metric__hint { font-size: var(--text-xs); }
}
.metric--primary { --tone-soft: var(--primary-soft); --tone-fg: var(--primary-text); }
.metric--success { --tone-soft: var(--success-soft); --tone-fg: var(--success-text); }
.metric--warning { --tone-soft: var(--warning-soft); --tone-fg: var(--warning-text); }
.metric--danger { --tone-soft: var(--danger-soft); --tone-fg: var(--danger-text); }
.metric--info { --tone-soft: var(--info-soft); --tone-fg: var(--info-text); }
.metric--neutral { --tone-soft: var(--surface-sunken); --tone-fg: var(--text-muted); }
</style>
