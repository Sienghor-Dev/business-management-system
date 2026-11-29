<script setup lang="ts">
import { computed } from 'vue';
import { ChevronLeft, ChevronRight } from 'lucide-vue-next';
const page = defineModel<number>('page', { required: true });
const props = defineProps<{ pageSize: number; total: number }>();
const pages = computed(() => Math.max(1, Math.ceil(props.total / props.pageSize)));
const from = computed(() => (props.total === 0 ? 0 : (page.value - 1) * props.pageSize + 1));
const to = computed(() => Math.min(props.total, page.value * props.pageSize));
</script>
<template>
  <nav class="pager" aria-label="Pagination">
    <span class="pager__info tabular">{{ from.toLocaleString() }}–{{ to.toLocaleString() }} of {{ total.toLocaleString() }}</span>
    <div class="pager__nav">
      <button type="button" class="ui-btn ui-btn--sm ui-btn--icon" :disabled="page <= 1" aria-label="Previous page" @click="page--"><ChevronLeft /></button>
      <span class="pager__page tabular">Page {{ page }} / {{ pages }}</span>
      <button type="button" class="ui-btn ui-btn--sm ui-btn--icon" :disabled="page >= pages" aria-label="Next page" @click="page++"><ChevronRight /></button>
    </div>
  </nav>
</template>
<style scoped>
.pager { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-top: 1px solid var(--border); color: var(--text-muted); font-size: var(--text-sm); }
.pager__nav { display: flex; align-items: center; gap: var(--space-2); }
</style>
