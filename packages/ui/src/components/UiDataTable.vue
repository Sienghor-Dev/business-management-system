<script setup lang="ts" generic="Row extends Record<string, any>">
import { computed } from 'vue';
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
    /**
     * Phones (≤ 640px): show each row as a card — first column as the title, the last right-aligned
     * column (usually the amount) top-right, the rest as label/value lines. `auto` does this when 3 or
     * more columns would otherwise share the width; tables of 1–2 columns read fine as rows.
     */
    stackOnPhone?: boolean | 'auto';
  }>(),
  { rowKey: 'id' as never, skeletonRows: 6, emptyTitle: 'Nothing here yet', stackOnPhone: 'auto' },
);
const sort = defineModel<{ key: string; order: 'asc' | 'desc' } | null>('sort', { default: null });
const emit = defineEmits<{ 'row-click': [row: Row] }>();

const phoneColumns = computed(() => props.columns.filter((c) => !c.hideBelow));
const stacked = computed(() => (props.stackOnPhone === 'auto' ? phoneColumns.value.length >= 3 : props.stackOnPhone));
const primaryKey = computed(() => phoneColumns.value[0]?.key);
const trailingKey = computed(() => [...phoneColumns.value].reverse().find((c) => c.align === 'right' && c.label && c.key !== primaryKey.value)?.key);
const cellRole = (c: Column<Row>) => (c.key === primaryKey.value ? 'cell-primary' : c.key === trailingKey.value ? 'cell-trailing' : null);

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
  <div class="table-wrap" :class="{ dense, stack: stacked }">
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
          <td v-for="c in columns" :key="c.key" :class="[c.hideBelow && `hide-${c.hideBelow}`, cellRole(c)]"><UiSkeleton :width="c.align === 'right' ? '50%' : '75%'" /></td>
        </tr>
      </tbody>
      <tbody v-else-if="rows?.length" :class="{ refreshing: loading }">
        <tr v-for="(row, i) in rows" :key="keyOf(row, i)" :class="{ clickable }" :tabindex="clickable ? 0 : undefined" @click="clickable && emit('row-click', row)" @keydown="onRowKey($event, row)">
          <td v-for="c in columns" :key="c.key" :style="{ textAlign: c.align ?? 'left' }" :class="[c.hideBelow && `hide-${c.hideBelow}`, c.align === 'right' && 'tabular', c.class, cellRole(c)]" :data-label="c.label">
            <div class="cell-v"><slot :name="`cell-${c.key}`" :row="row" :value="cell(row, c)">{{ cell(row, c) ?? '—' }}</slot></div>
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
tr.clickable:focus-visible { background: var(--surface-hover); outline: none; }
@media (hover: hover) { tr.clickable:hover { background: var(--surface-hover); } }
tr.clickable:active { background: var(--surface-hover); }
/* New rows (first load, next page, a new filter) fade in instead of snapping. */
tbody:not(.refreshing) tr { animation: ui-fade 260ms ease-out backwards; }
tbody.refreshing { opacity: 0.6; transition: opacity var(--duration-normal); }
:deep(tfoot td) { height: var(--row-h); padding: 6px var(--space-4); font-weight: var(--weight-semibold); background: var(--surface-sunken); border-top: 1px solid var(--border); }
/* Amounts keep their currency symbol on the same line. */
td.tabular { white-space: nowrap; }
@media (max-width: 640px) { .hide-sm { display: none; } }
@media (max-width: 900px) { .hide-md { display: none; } }
@media (max-width: 1200px) { .hide-lg { display: none; } }

/* Phone card layout (see `stackOnPhone`). */
@media (max-width: 640px) {
  .stack { overflow-x: visible; }
  .stack .table, .stack tbody, .stack tfoot { display: block; }
  .stack thead { display: none; }
  .stack tbody tr { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: var(--space-3); row-gap: 6px; padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
  .stack tbody tr:last-child { border-bottom: 0; }
  .stack td { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); height: auto; min-height: 0; padding: 0; border: 0; text-align: right !important; min-width: 0; }
  .stack td::before { content: attr(data-label); flex-shrink: 0; color: var(--text-muted); font-size: var(--text-xs); font-weight: var(--weight-semibold); text-transform: uppercase; letter-spacing: 0.04em; text-align: left; }
  .stack td[data-label='']::before { content: none; }
  .stack td[data-label=''] { justify-content: flex-end; }
  .stack .cell-v { min-width: 0; overflow-wrap: anywhere; }
  .stack td.cell-primary { grid-column: 1; grid-row: 1; display: block; text-align: left !important; font-weight: var(--weight-medium); }
  .stack td.cell-trailing { grid-column: 2; grid-row: 1; display: block; align-self: start; font-weight: var(--weight-semibold); }
  .stack td.cell-primary::before, .stack td.cell-trailing::before { content: none; }
  .stack td.cell-primary:only-child, .stack tr:not(:has(.cell-trailing)) td.cell-primary { grid-column: 1 / -1; }
  .stack td.hide-sm, .stack td.hide-md, .stack td.hide-lg { display: none; }
  .stack .skeleton-row td { display: block; }
  .stack :deep(tfoot tr) { display: flex; flex-wrap: wrap; justify-content: space-between; gap: var(--space-2) var(--space-4); padding: var(--space-3) var(--space-4); background: var(--surface-sunken); border-top: 1px solid var(--border); }
  .stack :deep(tfoot td) { height: auto; padding: 0; border: 0; background: none; }
  .stack :deep(tfoot td.hide-md), .stack :deep(tfoot td.hide-lg), .stack :deep(tfoot td.hide-sm) { display: none; }
}
</style>
