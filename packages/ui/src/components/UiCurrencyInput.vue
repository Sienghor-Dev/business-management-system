<script setup lang="ts">
import { computed } from 'vue';
import { CURRENCIES } from '@bms/shared';
import UiDecimalInput from './UiDecimalInput.vue';
const model = defineModel<string | null | undefined>();
const props = withDefaults(defineProps<{ currency?: string; invalid?: boolean; allowNegative?: boolean }>(), { currency: 'KHR' });
const def = computed(() => CURRENCIES[props.currency]);
</script>
<template>
  <UiDecimalInput v-model="model" :decimals="Math.max(def?.decimals ?? 2, 2)" :invalid="invalid" :allow-negative="allowNegative" :prefix="currency === 'USD' ? '$' : undefined" :suffix="currency !== 'USD' ? (def?.symbol ?? currency) : undefined" />
</template>
