<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
/** Smoothly tweens between numeric values; the formatter controls display. Skips animation under reduced motion. */
const props = withDefaults(defineProps<{ value: number; format?: (n: number) => string; duration?: number }>(), { duration: 600, format: (n: number) => String(Math.round(n)) });
const shown = ref(props.value);
let raf = 0;
const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
watch(
  () => props.value,
  (to, from) => {
    cancelAnimationFrame(raf);
    if (reduce || from === undefined) return void (shown.value = to);
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / props.duration);
      const eased = 1 - Math.pow(1 - t, 3);
      shown.value = from + (to - from) * eased;
      if (t < 1) raf = requestAnimationFrame(step);
      else shown.value = to;
    };
    raf = requestAnimationFrame(step);
  },
);
onBeforeUnmount(() => cancelAnimationFrame(raf));
</script>
<template><span class="tabular">{{ format(shown) }}</span></template>
