<script setup lang="ts">
const model = defineModel<boolean>({ default: false });
defineProps<{ label?: string; description?: string; disabled?: boolean }>();
</script>
<template>
  <label class="switch" :class="{ disabled }">
    <span v-if="label" class="switch__text">
      <span class="switch__label">{{ label }}</span>
      <span v-if="description" class="switch__desc">{{ description }}</span>
    </span>
    <input v-model="model" type="checkbox" role="switch" class="sr-only" :disabled="disabled" />
    <span class="switch__track" aria-hidden="true"><span class="switch__thumb" /></span>
  </label>
</template>
<style scoped>
.switch { display: flex; align-items: center; justify-content: space-between; gap: var(--space-4); cursor: pointer; }
.switch.disabled { opacity: 0.55; cursor: not-allowed; }
.switch__text { display: flex; flex-direction: column; }
.switch__label { font-weight: var(--weight-medium); }
.switch__desc { color: var(--text-muted); font-size: var(--text-sm); }
.switch__track { width: 38px; height: 22px; border-radius: 99px; background: var(--border-strong); position: relative; flex-shrink: 0; transition: background-color var(--duration-normal) ease; }
.switch__thumb { position: absolute; top: 3px; left: 3px; width: 16px; height: 16px; border-radius: 99px; background: #fff; box-shadow: 0 1px 3px rgb(0 0 0 / 0.25); transition: transform 260ms var(--ease-spring), width 160ms var(--ease-out); }
.switch:not(.disabled):active .switch__thumb { width: 20px; }
input:checked + .switch__track .switch__thumb { transform: translateX(16px); }
.switch:not(.disabled):active input:checked + .switch__track .switch__thumb { transform: translateX(12px); }
input:checked + .switch__track { background: var(--primary); }
input:focus-visible + .switch__track { box-shadow: 0 0 0 3px var(--focus-ring); }
</style>
