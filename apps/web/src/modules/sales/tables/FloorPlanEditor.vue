<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Circle, Minus, Plus, Square, Undo2 } from 'lucide-vue-next';
import { UiButton } from '@bms/ui';
import { FLOOR_COLUMNS, FLOOR_ROWS } from '@bms/contracts';
import type { DiningTable } from '@/app/types';

/**
 * One area's floor plan: tables sit on a 24 × 16 grid. Drag a table to move it, or select it and use the
 * arrow keys; tables not yet on the plan wait in the tray (tap one to place it on the first free spot).
 */
export interface Placement { id: string; posX: number | null; posY: number | null; width: number; height: number; shape: 'square' | 'round' }
const props = defineProps<{ tables: DiningTable[]; saving: boolean }>();
const emit = defineEmits<{ save: [Placement[]] }>();

const draft = ref<Placement[]>([]);
const reset = () => (draft.value = props.tables.map((t) => ({ id: t.id, posX: t.posX, posY: t.posY, width: t.width, height: t.height, shape: t.shape })));
watch(() => props.tables, reset, { immediate: true });
const dirty = computed(() => JSON.stringify(draft.value) !== JSON.stringify(props.tables.map((t) => ({ id: t.id, posX: t.posX, posY: t.posY, width: t.width, height: t.height, shape: t.shape }))));
const nameOf = computed(() => new Map(props.tables.map((t) => [t.id, t.name])));
const placed = computed(() => draft.value.filter((p) => p.posX !== null && p.posY !== null));
const tray = computed(() => draft.value.filter((p) => p.posX === null || p.posY === null));
const selectedId = ref<string | null>(null);
const selected = computed(() => draft.value.find((p) => p.id === selectedId.value) ?? null);

const overlaps = (a: Placement, b: Placement) => a.posX! < b.posX! + b.width && b.posX! < a.posX! + a.width && a.posY! < b.posY! + b.height && b.posY! < a.posY! + a.height;
const clashing = computed(() => new Set(placed.value.filter((a) => placed.value.some((b) => b.id !== a.id && overlaps(a, b))).map((a) => a.id)));
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

function place(p: Placement) {
  for (let y = 0; y + p.height <= FLOOR_ROWS; y++)
    for (let x = 0; x + p.width <= FLOOR_COLUMNS; x++) {
      const at = { ...p, posX: x, posY: y };
      if (!placed.value.some((o) => o.id !== p.id && overlaps(at, o))) {
        Object.assign(p, { posX: x, posY: y });
        selectedId.value = p.id;
        return;
      }
    }
}
function takeOff(p: Placement) {
  Object.assign(p, { posX: null, posY: null });
  selectedId.value = null;
}
function resize(p: Placement, dw: number, dh: number) {
  p.width = clamp(p.width + dw, 1, 8);
  p.height = clamp(p.height + dh, 1, 8);
  p.posX = clamp(p.posX ?? 0, 0, FLOOR_COLUMNS - p.width);
  p.posY = clamp(p.posY ?? 0, 0, FLOOR_ROWS - p.height);
}

// Dragging: the table follows the pointer cell by cell, keeping where it was grabbed.
const canvas = ref<HTMLElement | null>(null);
let drag: { p: Placement; dx: number; dy: number; pointerId: number } | null = null;
function cellAt(e: PointerEvent) {
  const r = canvas.value!.getBoundingClientRect();
  return { x: ((e.clientX - r.left) / r.width) * FLOOR_COLUMNS, y: ((e.clientY - r.top) / r.height) * FLOOR_ROWS };
}
function onDown(e: PointerEvent, p: Placement) {
  selectedId.value = p.id;
  const c = cellAt(e);
  drag = { p, dx: c.x - p.posX!, dy: c.y - p.posY!, pointerId: e.pointerId };
  (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
}
function onMove(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const c = cellAt(e);
  drag.p.posX = clamp(Math.round(c.x - drag.dx), 0, FLOOR_COLUMNS - drag.p.width);
  drag.p.posY = clamp(Math.round(c.y - drag.dy), 0, FLOOR_ROWS - drag.p.height);
}
const onUp = () => (drag = null);
function onKey(e: KeyboardEvent, p: Placement) {
  const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  const s = step[e.key];
  if (s) {
    e.preventDefault();
    p.posX = clamp(p.posX! + s[0], 0, FLOOR_COLUMNS - p.width);
    p.posY = clamp(p.posY! + s[1], 0, FLOOR_ROWS - p.height);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    takeOff(p);
  }
}
const boxStyle = (p: Placement) => ({
  left: `${(p.posX! / FLOOR_COLUMNS) * 100}%`, top: `${(p.posY! / FLOOR_ROWS) * 100}%`,
  width: `${(p.width / FLOOR_COLUMNS) * 100}%`, height: `${(p.height / FLOOR_ROWS) * 100}%`,
});
</script>

<template>
  <div class="fp">
    <div class="fp__tray" aria-label="Tables not on the plan">
      <span class="fp__label">{{ tray.length ? 'Not on the plan — tap to place' : 'Every table is on the plan' }}</span>
      <button v-for="p in tray" :key="p.id" type="button" class="fp__chip" @click="place(p)"><Plus aria-hidden="true" />{{ nameOf.get(p.id) }}</button>
    </div>
    <div ref="canvas" class="fp__canvas" :style="{ aspectRatio: `${FLOOR_COLUMNS} / ${FLOOR_ROWS}` }" @pointermove="onMove" @pointerup="onUp" @pointercancel="onUp" @click.self="selectedId = null">
      <button
        v-for="p in placed"
        :key="p.id"
        type="button"
        class="fp__table"
        :class="{ round: p.shape === 'round', selected: p.id === selectedId, clash: clashing.has(p.id) }"
        :style="boxStyle(p)"
        :aria-label="`Table ${nameOf.get(p.id)}, column ${p.posX! + 1}, row ${p.posY! + 1}${clashing.has(p.id) ? ', overlaps another table' : ''}. Arrow keys move it.`"
        @pointerdown.prevent="onDown($event, p)"
        @keydown="onKey($event, p)"
        @focus="selectedId = p.id"
      >{{ nameOf.get(p.id) }}</button>
    </div>
    <div class="fp__bar">
      <div v-if="selected && selected.posX !== null" class="fp__sel">
        <strong>Table {{ nameOf.get(selected.id) }}</strong>
        <span class="fp__group" aria-label="Width">
          W <button type="button" class="fp__step" aria-label="Narrower" :disabled="selected.width <= 1" @click="resize(selected, -1, 0)"><Minus /></button>
          <span class="tabular">{{ selected.width }}</span>
          <button type="button" class="fp__step" aria-label="Wider" :disabled="selected.width >= 8" @click="resize(selected, 1, 0)"><Plus /></button>
        </span>
        <span class="fp__group" aria-label="Height">
          H <button type="button" class="fp__step" aria-label="Shorter" :disabled="selected.height <= 1" @click="resize(selected, 0, -1)"><Minus /></button>
          <span class="tabular">{{ selected.height }}</span>
          <button type="button" class="fp__step" aria-label="Taller" :disabled="selected.height >= 8" @click="resize(selected, 0, 1)"><Plus /></button>
        </span>
        <span class="fp__group" role="radiogroup" aria-label="Shape">
          <button type="button" role="radio" class="fp__step" :aria-checked="selected.shape === 'square'" :class="{ on: selected.shape === 'square' }" aria-label="Square" @click="selected.shape = 'square'"><Square /></button>
          <button type="button" role="radio" class="fp__step" :aria-checked="selected.shape === 'round'" :class="{ on: selected.shape === 'round' }" aria-label="Round" @click="selected.shape = 'round'"><Circle /></button>
        </span>
        <UiButton size="sm" variant="ghost" @click="takeOff(selected)">Take off the plan</UiButton>
      </div>
      <p v-else class="fp__hint">Drag a table to move it, or select it and use the arrow keys.</p>
      <span v-if="clashing.size" class="fp__err" role="alert">Tables overlap: move them apart to save.</span>
      <div class="fp__actions">
        <UiButton v-if="dirty" size="sm" variant="ghost" :icon="Undo2" @click="reset">Undo changes</UiButton>
        <UiButton size="sm" variant="primary" :disabled="!dirty || !!clashing.size" :loading="saving" @click="emit('save', draft)">Save floor plan</UiButton>
      </div>
    </div>
  </div>
</template>

<style scoped>
.fp { display: flex; flex-direction: column; gap: var(--space-3); }
.fp__tray { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2); }
.fp__label { font-size: var(--text-sm); color: var(--text-muted); margin-right: var(--space-2); }
.fp__chip { display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; border: 1px dashed var(--border-strong); border-radius: var(--radius-full, 999px); background: var(--surface); color: var(--text); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.fp__chip svg { width: 14px; height: 14px; }
.fp__chip:hover { border-color: var(--primary); }
.fp__canvas {
  position: relative; width: 100%; border: 1px solid var(--border); border-radius: var(--radius-lg); touch-action: none;
  background-color: var(--surface-sunken, var(--surface));
  background-image: linear-gradient(to right, var(--border) 1px, transparent 1px), linear-gradient(to bottom, var(--border) 1px, transparent 1px);
  background-size: calc(100% / 24) calc(100% / 16);
}
.fp__table {
  position: absolute; display: flex; align-items: center; justify-content: center; padding: 2px; overflow: hidden;
  border: 2px solid color-mix(in srgb, var(--primary) 55%, var(--border)); border-radius: var(--radius-md); background: var(--surface); color: var(--text);
  font: inherit; font-weight: var(--weight-semibold); font-size: var(--text-sm); cursor: grab; user-select: none; touch-action: none; box-shadow: var(--shadow-sm);
}
.fp__table.round { border-radius: 50%; }
.fp__table.selected { border-color: var(--primary); box-shadow: 0 0 0 3px color-mix(in srgb, var(--primary) 30%, transparent); z-index: 1; }
.fp__table.clash { border-color: var(--danger, #d33); background: color-mix(in srgb, var(--danger, #d33) 10%, var(--surface)); }
.fp__table:active { cursor: grabbing; }
.fp__table:focus-visible { outline: 2px solid var(--focus-ring, var(--primary)); outline-offset: 2px; }
.fp__bar { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.fp__sel { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); }
.fp__group { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-sm); color: var(--text-muted); }
.fp__group .tabular { min-width: 1.5ch; text-align: center; color: var(--text); }
.fp__step { display: inline-flex; align-items: center; justify-content: center; width: 28px; height: 28px; border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--surface); color: var(--text); cursor: pointer; }
.fp__step svg { width: 14px; height: 14px; }
.fp__step.on { border-color: var(--primary); color: var(--primary); }
.fp__step:disabled { opacity: 0.5; cursor: default; }
.fp__hint { margin: 0; font-size: var(--text-sm); color: var(--text-muted); }
.fp__err { font-size: var(--text-sm); color: var(--danger-text); }
.fp__actions { display: flex; gap: var(--space-2); margin-left: auto; }
</style>
