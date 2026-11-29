<script setup lang="ts">
withDefaults(defineProps<{ width?: string; height?: string; lines?: number; circle?: boolean }>(), { width: '100%', height: '14px', lines: 1 });
</script>
<template>
  <div class="sk-wrap" aria-hidden="true">
    <span v-for="i in lines" :key="i" class="sk" :class="{ circle }" :style="{ width: i === lines && lines > 1 ? '60%' : width, height }" />
  </div>
</template>
<style scoped>
.sk-wrap { display: flex; flex-direction: column; gap: 8px; }
.sk { display: block; border-radius: var(--radius-sm); background: linear-gradient(90deg, var(--surface-sunken) 0%, var(--border) 50%, var(--surface-sunken) 100%); background-size: 200% 100%; animation: shimmer 1.4s ease-in-out infinite; }
.sk.circle { border-radius: 999px; }
@keyframes shimmer { from { background-position: 100% 0; } to { background-position: -100% 0; } }
</style>
