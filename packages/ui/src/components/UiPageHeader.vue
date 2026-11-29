<script setup lang="ts">
import UiBreadcrumb from './UiBreadcrumb.vue';
defineProps<{ title: string; description?: string; breadcrumbs?: { label: string; to?: string }[] }>();
</script>
<template>
  <header class="page-head">
    <UiBreadcrumb v-if="breadcrumbs?.length" :items="breadcrumbs" />
    <div class="page-head__row">
      <div class="page-head__text">
        <h1 class="page-head__title">{{ title }} <slot name="badge" /></h1>
        <p v-if="description" class="page-head__desc">{{ description }}</p>
      </div>
      <div v-if="$slots.actions" class="page-head__actions"><slot name="actions" /></div>
    </div>
    <slot />
  </header>
</template>
<style scoped>
.page-head { display: flex; flex-direction: column; gap: var(--space-2); margin-bottom: var(--space-6); }
.page-head__row { display: flex; align-items: flex-end; justify-content: space-between; gap: var(--space-4); flex-wrap: wrap; }
.page-head__title { font-size: var(--text-2xl); font-weight: var(--weight-bold); letter-spacing: -0.025em; display: flex; align-items: center; gap: var(--space-3); }
.page-head__desc { margin-top: var(--space-1); color: var(--text-muted); max-width: 720px; }
.page-head__actions { display: flex; gap: var(--space-2); flex-wrap: wrap; }
@media (max-width: 640px) { .page-head__title { font-size: var(--text-xl); } .page-head__actions { width: 100%; } }
</style>
