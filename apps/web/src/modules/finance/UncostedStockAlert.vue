<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { UiAlert, UiButton } from '@bms/ui';
import { api } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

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
const canValue = computed(() => !d.value?.openingBalancesPosted && session.can('opening_balances.manage') && session.hasFeature('finance.closing', 'write'));
function act() {
  if (props.here) emit('add');
  else router.push({ path: '/finance/closing', query: { value: 'uncosted' } });
}
</script>
<template>
  <UiAlert v-if="d?.count" tone="warning" :title="`${d.count} product${d.count === 1 ? '' : 's'} in stock ${d.count === 1 ? 'has' : 'have'} no cost`" class="uncosted" data-testid="uncosted-stock">
    Sales of {{ d.count === 1 ? 'it' : 'them' }} record no cost of goods sold, so profit looks higher than it really is: {{ names }}.
    <template v-if="d.openingBalancesPosted"> Opening balances are already posted, so ask your accountant to revalue {{ d.count === 1 ? 'it' : 'them' }} with the real unit cost.</template>
    <template v-else-if="!canValue"> Ask someone who manages opening balances to value this stock.</template>
    <template v-if="canValue" #actions><UiButton size="sm" variant="primary" @click="act">{{ here ? 'Add them to the valuation' : 'Set their cost' }}</UiButton></template>
  </UiAlert>
</template>
<style scoped>
.uncosted { margin-bottom: var(--space-4); }
</style>
