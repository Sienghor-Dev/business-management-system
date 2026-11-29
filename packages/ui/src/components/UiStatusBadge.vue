<script setup lang="ts">
import { computed } from 'vue';
type Tone = 'neutral' | 'success' | 'warning' | 'danger' | 'info' | 'primary';
const props = defineProps<{ status?: string; tone?: Tone; label?: string; dot?: boolean }>();

/** Shared status → tone vocabulary across modules. */
const TONES: Record<string, Tone> = {
  active: 'success', completed: 'success', posted: 'success', paid: 'success', approved: 'success', received: 'success', ok: 'success', free: 'neutral', fulfilled: 'success', closed: 'neutral',
  trial: 'info', in_progress: 'info', open: 'info', calculated: 'info', partial: 'warning', pending: 'warning', pending_approval: 'warning', past_due: 'warning', grace_period: 'warning', low: 'warning', draft: 'neutral', unpaid: 'warning',
  inactive: 'neutral', cancelled: 'neutral', expired: 'danger', voided: 'danger', rejected: 'danger', out: 'danger', suspended: 'danger', void: 'danger', not_received: 'neutral', read_only: 'warning',
};
const tone = computed<Tone>(() => props.tone ?? TONES[props.status ?? ''] ?? 'neutral');
const text = computed(() => props.label ?? (props.status ?? '').replace(/_/g, ' '));
</script>
<template>
  <span class="badge" :class="`badge--${tone}`"><span v-if="dot !== false" class="badge__dot" />{{ text }}</span>
</template>
<style scoped>
.badge { display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border-radius: 999px; font-size: var(--text-xs); font-weight: var(--weight-medium); text-transform: capitalize; white-space: nowrap; background: var(--surface-sunken); color: var(--text-muted); border: 1px solid var(--border); }
.badge__dot { width: 6px; height: 6px; border-radius: 99px; background: currentColor; opacity: 0.9; }
.badge--success { background: var(--success-soft); color: var(--success-text); border-color: color-mix(in srgb, var(--success) 25%, transparent); }
.badge--warning { background: var(--warning-soft); color: var(--warning-text); border-color: color-mix(in srgb, var(--warning) 25%, transparent); }
.badge--danger { background: var(--danger-soft); color: var(--danger-text); border-color: color-mix(in srgb, var(--danger) 25%, transparent); }
.badge--info { background: var(--info-soft); color: var(--info-text); border-color: color-mix(in srgb, var(--info) 25%, transparent); }
.badge--primary { background: var(--primary-soft); color: var(--primary-text); border-color: var(--primary-soft-border); }
</style>
