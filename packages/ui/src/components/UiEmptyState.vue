<script setup lang="ts">
import type { Component } from 'vue';
import { Inbox } from 'lucide-vue-next';
withDefaults(defineProps<{ icon?: Component; title: string; description?: string; compact?: boolean }>(), { icon: () => Inbox });
</script>
<template>
  <div class="empty" :class="{ compact }">
    <div class="empty__art" aria-hidden="true">
      <svg class="empty__rings" viewBox="0 0 120 120"><circle cx="60" cy="60" r="58" /><circle cx="60" cy="60" r="42" /></svg>
      <span class="empty__icon"><component :is="icon" /></span>
    </div>
    <h3 class="empty__title">{{ title }}</h3>
    <p v-if="description" class="empty__desc">{{ description }}</p>
    <div v-if="$slots.default" class="empty__actions"><slot /></div>
  </div>
</template>
<style scoped>
.empty { display: flex; flex-direction: column; align-items: center; text-align: center; padding: var(--space-12) var(--space-6); }
.empty.compact { padding: var(--space-8) var(--space-4); }
.empty__art { position: relative; width: 96px; height: 96px; display: grid; place-items: center; margin-bottom: var(--space-4); }
.empty__rings { position: absolute; inset: 0; width: 100%; height: 100%; fill: none; stroke: var(--border); stroke-dasharray: 3 5; }
.empty__icon { width: 52px; height: 52px; border-radius: var(--radius-lg); display: grid; place-items: center; background: var(--primary-soft); color: var(--primary-text); box-shadow: inset 0 0 0 1px var(--primary-soft-border); }
.empty__icon :deep(svg) { width: 24px; height: 24px; }
.empty__title { font-size: var(--text-md); }
.empty__desc { margin-top: var(--space-1); max-width: 380px; color: var(--text-muted); }
.empty__actions { margin-top: var(--space-5); display: flex; gap: var(--space-2); }
</style>
