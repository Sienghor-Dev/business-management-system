<script setup lang="ts">
/** Native date input styled to the design system: accessible and mobile-friendly. Model is YYYY-MM-DD. */
const model = defineModel<string | null | undefined>();
defineProps<{ invalid?: boolean; min?: string; max?: string }>();
</script>
<template>
  <input type="date" class="ui-control date" :value="model ?? ''" :min="min" :max="max" :aria-invalid="invalid || undefined" @input="model = ($event.target as HTMLInputElement).value || null" />
</template>
<style scoped>
.date { font-variant-numeric: tabular-nums; }
.date::-webkit-calendar-picker-indicator { opacity: 0.55; cursor: pointer; }
:global([data-theme='dark']) .date::-webkit-calendar-picker-indicator { filter: invert(1); }
</style>
