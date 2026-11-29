<script setup lang="ts" generic="T extends string | number | null">
const model = defineModel<T>();
defineProps<{ options: { value: T; label: string; disabled?: boolean }[]; placeholder?: string; invalid?: boolean }>();
</script>
<template>
  <select class="ui-control" :aria-invalid="invalid || undefined" :value="model ?? ''" @change="model = (($event.target as HTMLSelectElement).value === '' ? null : options[($event.target as HTMLSelectElement).selectedIndex - (placeholder !== undefined ? 1 : 0)]?.value) as T">
    <option v-if="placeholder !== undefined" value="">{{ placeholder }}</option>
    <option v-for="o in options" :key="String(o.value)" :value="o.value ?? ''" :disabled="o.disabled">{{ o.label }}</option>
  </select>
</template>
