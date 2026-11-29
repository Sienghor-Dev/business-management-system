<script setup lang="ts">
import UiDecimalInput from './UiDecimalInput.vue';
const model = defineModel<string | null | undefined>();
withDefaults(defineProps<{ decimals?: number; invalid?: boolean; stepper?: boolean; allowNegative?: boolean; suffix?: string; min?: number }>(), { decimals: 6 });
</script>
<template>
  <UiDecimalInput v-model="model" :decimals="decimals" :invalid="invalid" :stepper="stepper" :allow-negative="allowNegative" :suffix="suffix" :min="min" />
</template>
