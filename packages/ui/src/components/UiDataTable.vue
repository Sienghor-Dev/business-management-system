<script setup lang="ts" generic="Row extends Record<string, any>">
import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-vue-next';
import UiSkeleton from './UiSkeleton.vue';
import UiEmptyState from './UiEmptyState.vue';

export interface Column<R> {
  key: string;
  label: string;
  align?: 'left' | 'right' | 'center';
  width?: string;
  sortable?: boolean;
  /** Hide on narrow screens. */
  hideBelow?: 'sm' | 'md' | 'lg';
  value?: (row: R) => unknown;
  class?: string;
}

const props = withDefaults(
  defineProps<{
    columns: Column<Row>[];
    rows: Row[] | undefined;
    rowKey?: keyof Row | ((row: Row) => string);
    loading?: boolean;
    clickable?: boolean;
    emptyTitle?: string;
    emptyDescription?: string;
    skeletonRows?: number;
    dense?: boolean;
  }>(),
  { rowKey: 'id' as never, skeletonRows: 6, emptyTitle: 'Nothing here yet' },
);
const sort = defineModel<{ key: string; order: 'asc' | 'desc' } | null>('sort', { default: null });
const emit = defineEmits<{ 'row-click': [row: Row] }>();

const keyOf = (row: Row, i: number) => (typeof props.rowKey === 'function' ? props.rowKey(row) : String(row[props.rowKey as keyof Row] ?? i));
const cell = (row: Row, c: Column<Row>) => (c.value ? c.value(row) : row[c.key]);
function toggleSort(c: Column<Row>) {
  if (!c.sortable) return;
  sort.value = sort.value?.key === c.key ? { key: c.key, order: sort.value.order === 'asc' ? 'desc' : 'asc' } : { key: c.key, order: 'asc' };
}
function onRowKey(e: KeyboardEvent, row: Row) {
  if (props.clickable && (e.key === 'Enter' || e.key === ' ')) {
    e.preventDefault();
    emit('row-click', row);
  }
}
</script>

<template>
  <div class="table-wrap" :class="{ dense }">
    <table class="table">
      <thead>
        <tr>
          <th v-for="c in columns" :key="c.key" :style="{ width: c.width, textAlign: c.align ?? 'left' }" :class="[c.hideBelow && `hide-${c.hideBelow}`, { sortable: c.sortable }]" :aria-sort="sort?.key === c.key ? (sort.order === 'asc' ? 'ascending' : 'descending') : undefined" scope="col">
            <button v-if="c.sortable" type="button" class="th-sort" @click="toggleSort(c)">
              {{ c.label }}
              <ArrowUp v-if="sort?.key === c.key && sort.order === 'asc'" />
              <ArrowDown v-else-if="sort?.key === c.key" />
              <ChevronsUpDown v-else class="faint" />
            </button>
            <template v-else>{{ c.label }}</template>
          </th>
        </tr>
      </thead>
      <tbody v-if="loading && !rows?.length">
        <tr v-for="i in skeletonRows" :key="i" class="skeleton-row">
          <td v-for="c in columns" :key="c.key" :class="c.hideBelow && `hide-${c.hideBelow}`"><UiSkeleton :width="c.align === 'right' ? '50%' : '75%'" /></td>
        </tr>
      </tbody>
      <tbody v-else-if="rows?.length" :class="{ refreshing: loading }">
        <tr v-for="(row, i) in rows" :key="keyOf(row, i)" :class="{ clickable }" :tabindex="clickable ? 0 : undefined" @click="clickable && emit('row-click', row)" @keydown="onRowKey($event, row)">
          <td v-for="c in columns" :key="c.key" :style="{ textAlign: c.align ?? 'left' }" :class="[c.hideBelow && `hide-${c.hideBelow}`, c.align === 'right' && 'tabular', c.class]">
            <slot :name="`cell-${c.key}`" :row="row" :value="cell(row, c)">{{ cell(row, c) ?? '—' }}</slot>
          </td>
        </tr>
      </tbody>
      <tfoot v-if="$slots.footer && rows?.length"><slot name="footer" /></tfoot>
    </table>
    <slot v-if="!loading && !rows?.length" name="empty">
      <UiEmptyState :title="emptyTitle" :description="emptyDescription" compact />
    </slot>
  </div>
</template>

<style scoped>
.table-wrap { width: 100%; overflow-x: auto; -webkit-overflow-scrolling: touch; }
.table { width: 100%; border-collapse: separate; border-spacing: 0; font-size: var(--text-base); }
th { position: sticky; top: 0; z-index: 1; background: var(--surface-sunken); color: var(--text-muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); text-transform: uppercase; letter-spacing: 0.04em; padding: 10px var(--space-4); border-bottom: 1px solid var(--border); white-space: nowrap; }
th:first-child { border-top-left-radius: var(--radius-md); }
th:last-child { border-top-right-radius: var(--radius-md); }
.th-sort { display: inline-flex; align-items: center; gap: 4px; border: 0; background: none; padding: 0; color: inherit; font: inherit; text-transform: inherit; letter-spacing: inherit; cursor: pointer; }
.th-sort svg { width: 13px; height: 13px; }
.th-sort .faint { opacity: 0.45; }
td { height: var(--row-h); padding: 6px var(--space-4); border-bottom: 1px solid var(--border); vertical-align: middle; }
.dense td { height: 40px; }
tbody tr { transition: background-color var(--duration-fast) ease; }
tbody tr:last-child td { border-bottom: 0; }
tr.clickable { cursor: pointer; }
tr.clickable:hover, tr.clickable:focus-visible { background: var(--surface-hover); outline: none; }
tbody.refreshing { opacity: 0.6; transition: opacity var(--duration-normal); }
:deep(tfoot td) { height: var(--row-h); padding: 6px var(--space-4); font-weight: var(--weight-semibold); background: var(--surface-sunken); border-top: 1px solid var(--border); }
@media (max-width: 640px) { .hide-sm { display: none; } }
@media (max-width: 900px) { .hide-md { display: none; } }
@media (max-width: 1200px) { .hide-lg { display: none; } }
</style>
