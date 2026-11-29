<script setup lang="ts">
import { computed } from 'vue';
import { initials } from '../format';
const props = withDefaults(defineProps<{ name: string; size?: number }>(), { size: 32 });
const hue = computed(() => [...props.name].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) % 360, 7));
</script>
<template>
  <span class="avatar" :style="{ width: `${size}px`, height: `${size}px`, fontSize: `${size * 0.38}px`, '--h': hue }" :title="name">{{ initials(name) }}</span>
</template>
<style scoped>
.avatar { display: inline-grid; place-items: center; border-radius: 999px; flex-shrink: 0; font-weight: var(--weight-semibold); letter-spacing: 0.02em; color: hsl(var(--h) 45% 32%); background: hsl(var(--h) 70% 92%); box-shadow: inset 0 0 0 1px hsl(var(--h) 40% 80%); }
:global([data-theme='dark']) .avatar { color: hsl(var(--h) 70% 85%); background: hsl(var(--h) 35% 22%); box-shadow: inset 0 0 0 1px hsl(var(--h) 30% 32%); }
</style>
