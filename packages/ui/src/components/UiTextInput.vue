<script setup lang="ts">
import type { Component } from 'vue';
const model = defineModel<string | null | undefined>();
defineProps<{ icon?: Component; invalid?: boolean; suffix?: string; prefix?: string }>();
defineOptions({ inheritAttrs: false });
</script>
<template>
  <div class="ui-control text-input" :class="{ 'has-icon': icon }" :aria-invalid="invalid || undefined">
    <component :is="icon" v-if="icon" class="text-input__icon" aria-hidden="true" />
    <span v-if="prefix" class="text-input__affix">{{ prefix }}</span>
    <input v-bind="$attrs" :value="model ?? ''" class="text-input__el" :aria-invalid="invalid || undefined" @input="model = ($event.target as HTMLInputElement).value" />
    <span v-if="suffix" class="text-input__affix">{{ suffix }}</span>
    <slot name="end" />
  </div>
</template>
<style scoped>
.text-input { display: flex; align-items: center; gap: var(--space-2); padding: 0 var(--space-3); cursor: text; }
.text-input__el { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; padding: 0; }
.text-input__el::placeholder { color: var(--text-subtle); }
.text-input__icon { width: 16px; height: 16px; color: var(--text-subtle); flex-shrink: 0; }
.text-input__affix { color: var(--text-subtle); font-size: var(--text-sm); white-space: nowrap; }
</style>
