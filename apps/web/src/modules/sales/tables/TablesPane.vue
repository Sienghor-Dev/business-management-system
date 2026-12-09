<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { Plus, Receipt, Utensils } from 'lucide-vue-next';
import { UiButton, UiEmptyState, UiSkeleton, formatMoney, formatQuantity } from '@bms/ui';
import { FLOOR_COLUMNS } from '@bms/contracts';
import type { DiningTable, OpenBillSummary } from '@/app/types';

/**
 * Tables and open bills at the till (Advanced POS): tables by area, each free or showing its bill's total,
 * items and time open; bills kept under a name are listed first. Tap a free table to open a bill on it.
 */
const props = defineProps<{
  tables: DiningTable[];
  bills: OpenBillSummary[];
  loading: boolean;
  currency: string;
  activeId: string | null;
  /** False once the add-on has ended: existing bills only. */
  canOpen: boolean;
  canSetUp: boolean;
}>();
const emit = defineEmits<{ open: [billId: string]; openTable: [table: DiningTable]; newBill: [] }>();

const now = ref(Date.now());
const tick = setInterval(() => (now.value = Date.now()), 30_000);
onBeforeUnmount(() => clearInterval(tick));
function since(iso: string) {
  const min = Math.max(0, Math.floor((now.value - new Date(iso).getTime()) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

const byTable = computed(() => new Map(props.bills.filter((b) => b.tableId).map((b) => [b.tableId!, b])));
const named = computed(() => props.bills.filter((b) => !b.tableId));
const areas = computed(() => {
  const m = new Map<string, DiningTable[]>();
  for (const t of props.tables) if (t.active || byTable.value.has(t.id)) m.set(t.area, [...(m.get(t.area) ?? []), t]);
  return [...m].map(([area, list]) => {
    // Tables placed on the area's floor plan are drawn where they stand; the rest follow in a grid.
    const placed = list.filter((t) => t.posX !== null && t.posY !== null);
    const rows = Math.max(4, ...placed.map((t) => t.posY! + t.height));
    return { area: area || 'Tables', list: list.filter((t) => t.posX === null || t.posY === null), placed, rows };
  });
});
const boxStyle = (t: DiningTable, rows: number) => ({
  left: `${(t.posX! / FLOOR_COLUMNS) * 100}%`, top: `${(t.posY! / rows) * 100}%`, width: `${(t.width / FLOOR_COLUMNS) * 100}%`, height: `${(t.height / rows) * 100}%`,
});
const items = (b: OpenBillSummary) => `${formatQuantity(b.itemCount)} item${Number(b.itemCount) === 1 ? '' : 's'}`;
</script>

<template>
  <div class="tp">
    <div class="tp__bar">
      <span class="tp__count">{{ bills.length }} open bill{{ bills.length === 1 ? '' : 's' }}</span>
      <UiButton v-if="canOpen" size="sm" :icon="Plus" @click="emit('newBill')">Bill with a name</UiButton>
    </div>
    <template v-if="loading"><UiSkeleton v-for="i in 2" :key="i" height="96px" /></template>
    <template v-else>
      <section v-if="named.length" class="tp__area" aria-labelledby="tp-named">
        <h3 id="tp-named">Bills with a name</h3>
        <div class="tp__grid">
          <button v-for="b in named" :key="b.id" type="button" class="tt busy" :class="{ active: b.id === activeId }" :aria-label="`${b.label}, ${formatMoney(b.total, currency)}, ${items(b)}`" @click="emit('open', b.id)">
            <span class="tt__name"><Receipt aria-hidden="true" />{{ b.label }}</span>
            <strong class="tt__total tabular">{{ formatMoney(b.total, currency) }}</strong>
            <span class="tt__meta">{{ items(b) }} · {{ since(b.openedAt) }}</span>
          </button>
        </div>
      </section>
      <section v-for="a in areas" :key="a.area" class="tp__area" :aria-label="a.area">
        <h3>{{ a.area }}</h3>
        <div v-if="a.placed.length" class="tp__floor" :style="{ aspectRatio: `${FLOOR_COLUMNS} / ${a.rows}` }">
          <template v-for="t in a.placed" :key="t.id">
            <button
              v-if="byTable.get(t.id)"
              type="button"
              class="ft busy"
              :class="{ round: t.shape === 'round', active: byTable.get(t.id)!.id === activeId }"
              :style="boxStyle(t, a.rows)"
              :aria-label="`Table ${t.name}, ${formatMoney(byTable.get(t.id)!.total, currency)}, ${items(byTable.get(t.id)!)}`"
              @click="emit('open', byTable.get(t.id)!.id)"
            >
              <span class="ft__name">{{ t.name }}</span>
              <span class="ft__total tabular">{{ formatMoney(byTable.get(t.id)!.total, currency) }}</span>
              <span class="ft__meta">{{ since(byTable.get(t.id)!.openedAt) }}</span>
            </button>
            <button v-else-if="t.active" type="button" class="ft" :class="{ round: t.shape === 'round' }" :style="boxStyle(t, a.rows)" :disabled="!canOpen" :aria-label="`Table ${t.name}, free`" @click="emit('openTable', t)">
              <span class="ft__name">{{ t.name }}</span>
              <span v-if="t.seats" class="ft__meta">{{ t.seats }} seats</span>
            </button>
          </template>
        </div>
        <div v-if="a.list.length" class="tp__grid">
          <template v-for="t in a.list" :key="t.id">
            <button
              v-if="byTable.get(t.id)"
              type="button"
              class="tt busy"
              :class="{ active: byTable.get(t.id)!.id === activeId }"
              :aria-label="`Table ${t.name}, ${formatMoney(byTable.get(t.id)!.total, currency)}, ${items(byTable.get(t.id)!)}`"
              @click="emit('open', byTable.get(t.id)!.id)"
            >
              <span class="tt__name">{{ t.name }}<span v-if="byTable.get(t.id)!.name" class="tt__sub">{{ byTable.get(t.id)!.name }}</span></span>
              <strong class="tt__total tabular">{{ formatMoney(byTable.get(t.id)!.total, currency) }}</strong>
              <span class="tt__meta">{{ items(byTable.get(t.id)!) }} · {{ since(byTable.get(t.id)!.openedAt) }}</span>
            </button>
            <button v-else type="button" class="tt" :disabled="!canOpen" :aria-label="`Table ${t.name}, free`" @click="emit('openTable', t)">
              <span class="tt__name">{{ t.name }}</span>
              <span class="tt__free">Free</span>
            </button>
          </template>
        </div>
      </section>
      <UiEmptyState
        v-if="!areas.length && !named.length"
        :icon="Utensils"
        title="No tables yet"
        :description="canSetUp ? 'Add your tables under Sell → Tables, or keep a bill under a customer\'s name.' : 'Ask a manager to add the tables, or keep a bill under a customer\'s name.'"
        compact
      />
    </template>
  </div>
</template>

<style scoped>
.tp { display: flex; flex-direction: column; gap: var(--space-4); overflow-y: auto; padding-bottom: var(--space-4); }
.tp__bar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); }
.tp__count { color: var(--text-muted); font-size: var(--text-sm); }
.tp__area h3 { margin: 0 0 var(--space-2); font-size: var(--text-xs); font-weight: var(--weight-semibold); letter-spacing: 0.06em; text-transform: uppercase; color: var(--text-subtle); }
.tp__grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(132px, 1fr)); gap: var(--space-3); }
.tp__floor {
  position: relative; width: 100%; margin-bottom: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--surface-sunken, var(--surface)); container-type: inline-size;
}
.ft {
  position: absolute; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 1px; padding: 2px; overflow: hidden;
  border: 1px dashed var(--border-strong); border-radius: var(--radius-md); background: var(--surface); color: var(--text); font: inherit; cursor: pointer; line-height: 1.15;
  transition: border-color var(--duration-fast), box-shadow var(--duration-fast);
}
.ft.round { border-radius: 50%; }
.ft:disabled { cursor: default; opacity: 0.6; }
.ft.busy { border-style: solid; border-color: color-mix(in srgb, var(--primary) 55%, var(--border)); background: color-mix(in srgb, var(--primary) 10%, var(--surface)); box-shadow: var(--shadow-sm); }
.ft.active { border-color: var(--primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary) 35%, transparent); }
@media (hover: hover) { .ft:not(:disabled):hover { border-color: var(--primary); } }
.ft:focus-visible { outline: 2px solid var(--focus-ring, var(--primary)); outline-offset: 2px; }
.ft__name { font-weight: var(--weight-semibold); font-size: clamp(11px, 1.9cqi, 15px); }
.ft__total { font-size: clamp(10px, 1.6cqi, 13px); font-weight: var(--weight-semibold); }
.ft__meta { font-size: clamp(9px, 1.3cqi, 12px); color: var(--text-muted); }
.tt {
  display: flex; flex-direction: column; align-items: flex-start; gap: 4px; min-height: 96px; padding: var(--space-3); text-align: left;
  border: 1px dashed var(--border-strong); border-radius: var(--radius-lg); background: transparent; color: var(--text); font: inherit; cursor: pointer;
  transition: border-color var(--duration-fast), box-shadow var(--duration-fast), transform var(--duration-fast) var(--ease-out);
}
.tt:disabled { cursor: default; opacity: 0.6; }
.tt.busy { border-style: solid; border-color: color-mix(in srgb, var(--primary) 45%, var(--border)); background: var(--surface); box-shadow: var(--shadow-sm); }
.tt.active { border-color: var(--primary); box-shadow: 0 0 0 2px color-mix(in srgb, var(--primary) 35%, transparent); }
@media (hover: hover) { .tt:not(:disabled):hover { border-color: var(--primary); transform: translateY(-1px); } }
.tt:focus-visible { outline: 2px solid var(--focus-ring, var(--primary)); outline-offset: 2px; }
.tt__name { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; font-weight: var(--weight-semibold); font-size: var(--text-md, 15px); }
.tt__name svg { width: 15px; height: 15px; color: var(--text-subtle); }
.tt__sub { font-weight: var(--weight-normal, 400); font-size: var(--text-sm); color: var(--text-muted); }
.tt__total { margin-top: auto; font-size: 15px; }
.tt__meta { font-size: var(--text-xs); color: var(--text-muted); }
.tt__free { margin-top: auto; font-size: var(--text-sm); color: var(--text-subtle); }
</style>
