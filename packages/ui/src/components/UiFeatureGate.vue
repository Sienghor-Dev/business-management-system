<script setup lang="ts">
import { computed } from 'vue';
import { Lock, Sparkles } from 'lucide-vue-next';
import { useUiConfig } from '../composables/config';
/**
 * Shows content when the business is entitled to the feature. Locked features
 * get a clear upgrade prompt instead of a broken page; read-only access shows
 * content with a notice.
 */
const props = withDefaults(defineProps<{ feature: string; level?: 'read' | 'write'; title?: string; description?: string; inline?: boolean }>(), { level: 'read' });
const ui = useUiConfig();
const access = computed(() => ui.feature(props.feature));
const allowed = computed(() => access.value === 'full' || (access.value === 'read_only' && props.level === 'read'));
</script>
<template>
  <template v-if="allowed">
    <div v-if="access === 'read_only' && !inline" class="readonly-note" role="status">
      <Lock aria-hidden="true" /> Your subscription for this module has ended. Existing records are available read-only.
      <button type="button" class="ui-link-button" @click="ui.onUpgrade?.(feature)">Renew</button>
    </div>
    <slot />
  </template>
  <slot v-else name="locked">
    <div v-if="!inline" class="locked">
      <span class="locked__icon"><Sparkles aria-hidden="true" /></span>
      <h3>{{ title ?? 'Upgrade to unlock this module' }}</h3>
      <p class="muted">{{ description ?? 'This capability is not included in your current subscription. Your existing data is never affected by plan changes.' }}</p>
      <button type="button" class="ui-btn ui-btn--primary" @click="ui.onUpgrade?.(feature)">View plans</button>
    </div>
  </slot>
</template>
<style scoped>
.readonly-note { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-4); padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); background: var(--warning-soft); color: var(--warning-text); font-size: var(--text-sm); }
.readonly-note svg { width: 15px; height: 15px; }
.locked { display: flex; flex-direction: column; align-items: center; text-align: center; gap: var(--space-3); padding: var(--space-12) var(--space-6); border: 1px dashed var(--border-strong); border-radius: var(--radius-xl); background: radial-gradient(circle at 50% 0%, var(--primary-soft), transparent 65%); }
.locked__icon { width: 52px; height: 52px; display: grid; place-items: center; border-radius: 16px; background: var(--primary); color: var(--on-primary); box-shadow: 0 8px 24px -8px var(--primary); }
.locked__icon svg { width: 24px; height: 24px; }
.locked h3 { font-size: var(--text-lg); }
.locked p { max-width: 440px; }
</style>
