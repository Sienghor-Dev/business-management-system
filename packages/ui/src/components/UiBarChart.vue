<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
/**
 * Single-series bar chart (magnitude over time/category). One hue, thin bars
 * with rounded data-ends, recessive grid, per-bar hover tooltip and an
 * accessible table equivalent. The title outside names the series (no legend).
 */
const props = withDefaults(
  defineProps<{ data: { label: string; value: number; tooltip?: string; sublabel?: string }[]; height?: number; format?: (n: number) => string; label: string }>(),
  { height: 220, format: (n: number) => n.toLocaleString() },
);
const hover = ref<number | null>(null);
const max = computed(() => {
  const m = Math.max(0, ...props.data.map((d) => d.value));
  if (m === 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(m));
  return Math.ceil(m / mag) * mag; // round up to a clean axis value
});
const ticks = computed(() => [0, 0.5, 1].map((t) => t * max.value));
const W = 100;
const gap = 0.6;
const barW = computed(() => Math.max(0.8, W / Math.max(1, props.data.length) - gap));
const x = (i: number) => (W / props.data.length) * i + gap / 2;
const PAD_TOP = 8;
const plotH = computed(() => props.height - 28 - PAD_TOP);
const h = (v: number) => (v / max.value) * plotH.value;
/** As many axis labels as fit (~60px each, at most 7); the last is always shown and never crowded by a neighbour. */
const plotEl = ref<HTMLElement | null>(null);
const plotWidth = ref(0);
let ro: ResizeObserver | null = null;
onMounted(() => {
  if (!plotEl.value || typeof ResizeObserver === 'undefined') return;
  ro = new ResizeObserver(([e]) => (plotWidth.value = e!.contentRect.width));
  ro.observe(plotEl.value);
});
onBeforeUnmount(() => ro?.disconnect());
const maxLabels = computed(() => (plotWidth.value ? Math.max(2, Math.min(7, Math.floor(plotWidth.value / 60))) : 7));
const step = computed(() => Math.max(1, Math.ceil(props.data.length / maxLabels.value)));
const showLabel = (i: number) => i === props.data.length - 1 || (i % step.value === 0 && props.data.length - 1 - i >= Math.max(2, step.value));
</script>
<template>
  <div class="chart" :style="{ height: `${height}px` }">
    <div ref="plotEl" class="chart__plot" role="img" :aria-label="label">
      <div v-for="t in ticks" :key="t" class="chart__grid" :style="{ bottom: `${28 + h(t)}px` }"><span class="chart__tick tabular">{{ format(t) }}</span></div>
      <svg class="chart__svg" :viewBox="`0 0 ${W} ${height}`" preserveAspectRatio="none" aria-hidden="true">
        <g v-for="(d, i) in data" :key="d.label">
          <rect class="chart__hit" :x="x(i) - gap / 2" y="0" :width="W / data.length" :height="height - 28" @mouseenter="hover = i" @mouseleave="hover = null" />
          <path
            v-if="d.value > 0"
            class="chart__bar"
            :class="{ active: hover === i, dim: hover !== null && hover !== i }"
            :style="{ animationDelay: `${i * 28}ms` }"
            :d="`M${x(i)},${height - 28} V${height - 28 - h(d.value) + 1.5} q0,-1.5 ${Math.min(1.5, barW / 2)},-1.5 H${x(i) + barW - Math.min(1.5, barW / 2)} q${Math.min(1.5, barW / 2)},0 ${Math.min(1.5, barW / 2)},1.5 V${height - 28} Z`"
          />
          <rect v-else class="chart__zero" :x="x(i)" :y="height - 29" :width="barW" height="1" />
        </g>
        <line class="chart__base" x1="0" :x2="W" :y1="height - 28" :y2="height - 28" />
      </svg>
      <div class="chart__labels">
        <span v-for="(d, i) in data" :key="d.label" :style="{ left: `${(x(i) + barW / 2)}%` }" :class="{ show: showLabel(i) }">{{ d.label }}</span>
      </div>
      <div v-if="hover !== null && data[hover]" class="chart__tip" :style="{ left: `${x(hover) + barW / 2}%`, bottom: `${28 + h(data[hover]!.value) + 10}px` }">
        <strong class="tabular">{{ data[hover]!.tooltip ?? format(data[hover]!.value) }}</strong>
        <span>{{ data[hover]!.sublabel ?? data[hover]!.label }}</span>
      </div>
    </div>
    <table class="sr-only">
      <caption>{{ label }}</caption>
      <tr v-for="d in data" :key="d.label"><th scope="row">{{ d.label }}</th><td>{{ d.tooltip ?? format(d.value) }}</td></tr>
    </table>
  </div>
</template>
<style scoped>
.chart { position: relative; }
.chart__plot { position: absolute; inset: 0 0 0 52px; }
.chart__svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; }
.chart__grid { position: absolute; left: 0; right: 0; height: 0; border-top: 1px dashed var(--border); }
.chart__tick { position: absolute; right: calc(100% + 8px); top: -8px; font-size: 11px; color: var(--text-subtle); white-space: nowrap; }
.chart__base { stroke: var(--border-strong); stroke-width: 1; vector-effect: non-scaling-stroke; }
.chart__bar { fill: var(--primary); transition: opacity var(--duration-fast), fill var(--duration-fast); transform-box: fill-box; transform-origin: bottom; animation: bar-grow 640ms var(--ease-out) backwards; }
@keyframes bar-grow { from { transform: scaleY(0); } to { transform: none; } }
.chart__bar.active { fill: var(--primary-hover); }
.chart__bar.dim { opacity: 0.55; }
.chart__zero { fill: var(--border-strong); }
.chart__hit { fill: transparent; cursor: default; }
.chart__labels { position: absolute; left: 0; right: 0; bottom: 0; height: 22px; }
.chart__labels span { position: absolute; transform: translateX(-50%); font-size: 11px; color: var(--text-subtle); white-space: nowrap; visibility: hidden; }
.chart__labels span.show { visibility: visible; }
.chart__tip { animation: ui-fade 120ms ease-out; position: absolute; transform: translateX(-50%); pointer-events: none; padding: 6px 10px; border-radius: var(--radius-md); background: var(--surface-raised); border: 1px solid var(--border); box-shadow: var(--shadow-md); display: flex; flex-direction: column; white-space: nowrap; font-size: var(--text-sm); z-index: 2; }
.chart__tip span { color: var(--text-muted); font-size: var(--text-xs); }
</style>
