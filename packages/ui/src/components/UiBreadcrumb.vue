<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next';
import { useUiConfig } from '../composables/config';
defineProps<{ items: { label: string; to?: string }[] }>();
const ui = useUiConfig();
</script>
<template>
  <nav aria-label="Breadcrumb" class="crumbs">
    <ol>
      <li v-for="(item, i) in items" :key="i">
        <component :is="ui.linkComponent" v-if="item.to && i < items.length - 1" :to="item.to" :href="item.to" class="crumbs__link">{{ item.label }}</component>
        <span v-else :aria-current="i === items.length - 1 ? 'page' : undefined">{{ item.label }}</span>
        <ChevronRight v-if="i < items.length - 1" class="crumbs__sep" aria-hidden="true" />
      </li>
    </ol>
  </nav>
</template>
<style scoped>
.crumbs ol { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; list-style: none; margin: 0; padding: 0; font-size: var(--text-sm); color: var(--text-subtle); }
.crumbs li { display: inline-flex; align-items: center; gap: 4px; }
.crumbs__link { color: var(--text-muted); }
.crumbs__sep { width: 14px; height: 14px; opacity: 0.7; }
</style>
