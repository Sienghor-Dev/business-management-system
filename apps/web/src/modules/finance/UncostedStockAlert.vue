<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import { UiAlert, UiButton } from '@bms/ui';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import RevalueStockModal from './RevalueStockModal.vue';

/**
 * Warns when products in stock have no cost (e.g. entered on Free before upgrading to Finance):
 * their sales post no cost of goods sold, so profit is overstated until the stock is valued.
 * `here` = shown on the Opening balances page itself, where the action fills the valuation.
 */
interface UncostedStock { count: number; products: { productId: string; name: string; sku: string | null; quantity: string }[]; openingBalancesPosted: boolean; message: string | null }
const props = defineProps<{ here?: boolean }>();
const emit = defineEmits<{ add: [] }>();
const session = useSession();
const router = useRouter();

const allowed = computed(() => session.hasFeature('finance.ledger') && session.can(['accounts.view', 'opening_balances.manage', 'periods.close', 'costing.view']));
const q = useApiQuery(['finance', 'uncosted'], () => api.get<{ data: UncostedStock }>('/finance/inventory/uncosted').then((r) => r.data), { enabled: () => allowed.value });
const d = computed(() => (allowed.value ? q.data.value : undefined));
const names = computed(() => {
  const list = d.value?.products.slice(0, 5).map((p) => p.name) ?? [];
  const more = (d.value?.count ?? 0) - list.length;
  return list.join(', ') + (more > 0 ? ` and ${more} more` : '');
});
// Once opening balances are posted, the stock is valued by revaluing it (one product at a time).
const canRevalue = computed(() => !!d.value?.openingBalancesPosted && session.can('costing.manage') && session.hasFeature('finance.costing', 'write'));
const revalueOpen = ref(false);
const canValue = computed(() => !d.value?.openingBalancesPosted && session.can('opening_balances.manage') && session.hasFeature('finance.closing', 'write'));
function act() {
  if (props.here) emit('add');
  else router.push({ path: '/finance/closing', query: { value: 'uncosted' } });
}
</script>
<template>
  <UiAlert v-if="d?.count" tone="warning" :title="`${d.count} product${d.count === 1 ? '' : 's'} in stock ${d.count === 1 ? 'has' : 'have'} no cost`" class="uncosted" data-testid="uncosted-stock">
    Sales of {{ d.count === 1 ? 'it' : 'them' }} record no cost of goods sold, so profit looks higher than it really is: {{ names }}.
    <template v-if="d.openingBalancesPosted && canRevalue"> Set the real cost of one unit of each.</template>
    <template v-else-if="d.openingBalancesPosted"> Opening balances are already posted, so ask someone who manages inventory costs to revalue {{ d.count === 1 ? 'it' : 'them' }} with the real unit cost.</template>
    <template v-else-if="!canValue"> Ask someone who manages opening balances to value this stock.</template>
    <template v-if="canValue" #actions><UiButton size="sm" variant="primary" @click="act">{{ here ? 'Add them to the valuation' : 'Set their cost' }}</UiButton></template>
    <template v-else-if="canRevalue" #actions><UiButton size="sm" variant="primary" @click="revalueOpen = true">Set their cost</UiButton></template>
  </UiAlert>
  <RevalueStockModal v-if="canRevalue && d?.count" v-model:open="revalueOpen" :choices="d.products" />
</template>
<style scoped>
.uncosted { margin-bottom: var(--space-4); }
</style>
