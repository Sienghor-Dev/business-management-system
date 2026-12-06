<script setup lang="ts">
import { computed } from 'vue';
import { AlertTriangle, CheckCircle2, Info, XCircle } from 'lucide-vue-next';
const props = withDefaults(defineProps<{ tone?: 'info' | 'success' | 'warning' | 'danger'; title?: string }>(), { tone: 'info' });
const icon = computed(() => ({ info: Info, success: CheckCircle2, warning: AlertTriangle, danger: XCircle })[props.tone]);
</script>
<template>
  <div class="alert" :class="`alert--${tone}`" :role="tone === 'danger' ? 'alert' : 'status'">
    <component :is="icon" class="alert__icon" aria-hidden="true" />
    <div class="alert__body">
      <strong v-if="title" class="alert__title">{{ title }}</strong>
      <div class="alert__text"><slot /></div>
    </div>
    <div v-if="$slots.actions" class="alert__actions"><slot name="actions" /></div>
  </div>
</template>
<style scoped>
.alert { display: flex; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-radius: var(--radius-md); border: 1px solid; align-items: flex-start; }
.alert__icon { width: 18px; height: 18px; margin-top: 1px; flex-shrink: 0; }
.alert__body { flex: 1; min-width: 0; }
.alert__title { display: block; font-weight: var(--weight-semibold); margin-bottom: 2px; }
.alert__text { color: var(--text-muted); }
.alert__actions { flex-shrink: 0; }
/* Phones: the action goes under the text instead of squeezing it into a narrow column. */
@media (max-width: 640px) {
  .alert { flex-wrap: wrap; }
  .alert__actions { flex-basis: 100%; padding-left: calc(18px + var(--space-3)); }
}
.alert--info { background: var(--info-soft); border-color: color-mix(in srgb, var(--info) 25%, transparent); color: var(--info-text); }
.alert--success { background: var(--success-soft); border-color: color-mix(in srgb, var(--success) 25%, transparent); color: var(--success-text); }
.alert--warning { background: var(--warning-soft); border-color: color-mix(in srgb, var(--warning) 30%, transparent); color: var(--warning-text); }
.alert--danger { background: var(--danger-soft); border-color: color-mix(in srgb, var(--danger) 25%, transparent); color: var(--danger-text); }
</style>
