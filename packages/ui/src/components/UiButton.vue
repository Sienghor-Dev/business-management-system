<script setup lang="ts">
import type { Component } from 'vue';
import UiSpinner from './UiSpinner.vue';

withDefaults(
  defineProps<{
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft';
    size?: 'sm' | 'md' | 'lg';
    type?: 'button' | 'submit' | 'reset';
    loading?: boolean;
    disabled?: boolean;
    icon?: Component;
    iconRight?: Component;
    iconOnly?: boolean;
    block?: boolean;
    label?: string;
  }>(),
  { variant: 'secondary', size: 'md', type: 'button' },
);
</script>

<template>
  <button
    :type="type"
    :class="['ui-btn', `ui-btn--${variant}`, size !== 'md' && `ui-btn--${size}`, { 'ui-btn--icon': iconOnly, 'ui-btn--block': block }]"
    :disabled="disabled || loading"
    :aria-busy="loading || undefined"
    :aria-label="iconOnly ? label : undefined"
    :title="iconOnly ? label : undefined"
  >
    <UiSpinner v-if="loading" :size="14" />
    <component :is="icon" v-else-if="icon" aria-hidden="true" />
    <span v-if="!iconOnly"><slot>{{ label }}</slot></span>
    <component :is="iconRight" v-if="iconRight && !loading" aria-hidden="true" />
  </button>
</template>
