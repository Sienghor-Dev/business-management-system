<script setup lang="ts">
import { useId } from '../composables/overlay';
const props = defineProps<{ label?: string; hint?: string; error?: string | null; required?: boolean; id?: string }>();
const fieldId = props.id ?? useId('field');
</script>
<template>
  <div class="field" :class="{ 'field--error': !!error }">
    <label v-if="label" :for="fieldId" class="field__label">{{ label }}<span v-if="required" class="field__req" aria-hidden="true">*</span></label>
    <slot :id="fieldId" :invalid="!!error" :describedby="error || hint ? `${fieldId}-msg` : undefined" />
    <p v-if="error" :id="`${fieldId}-msg`" class="field__msg field__msg--error" role="alert">{{ error }}</p>
    <p v-else-if="hint" :id="`${fieldId}-msg`" class="field__msg">{{ hint }}</p>
  </div>
</template>
<style scoped>
.field { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.field__label { font-size: var(--text-sm); font-weight: var(--weight-medium); color: var(--text); }
.field__req { color: var(--danger); margin-left: 2px; }
.field__msg { font-size: var(--text-xs); color: var(--text-subtle); }
.field__msg--error { color: var(--danger-text); }
</style>
