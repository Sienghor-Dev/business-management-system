<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { UiAlert, UiButton, UiCurrencyInput, UiFormField, UiModal, UiSelect, UiTextInput, formatMoney, formatQuantity } from '@bms/ui';
import { api } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { ProductDetail } from '@/app/types';

/**
 * Revalue stock on hand: set the real cost of one unit of a product at one location. The stock's value
 * moves and the difference is posted to inventory adjustment (POST /finance/inventory/revalue).
 * Opened from a product page (`productId`) or from the no-cost warning (`choices`: the products to pick from).
 */
const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ productId?: string; choices?: { productId: string; name: string }[] }>();
const session = useSession();

const chosenId = ref<string | null>(null);
const locationId = ref<string | null>(null);
const unitCost = ref('');
const reason = ref('');
const errors = ref<Record<string, string>>({});
watch(open, (v) => {
  if (!v) return;
  chosenId.value = props.productId ?? props.choices?.[0]?.productId ?? null;
  unitCost.value = '';
  reason.value = '';
  errors.value = {};
}, { immediate: true });

const product = useApiQuery(computed(() => ['product', chosenId.value]), () => api.get<{ data: ProductDetail }>(`/products/${chosenId.value}`).then((r) => r.data), { enabled: () => open.value && !!chosenId.value });
const stocked = computed(() => (product.data.value?.balances ?? []).filter((b) => Number(b.quantity) > 0));
watch(stocked, (list) => {
  if (!list.some((b) => b.locationId === locationId.value)) locationId.value = list[0]?.locationId ?? null;
}, { immediate: true });
const balance = computed(() => stocked.value.find((b) => b.locationId === locationId.value));
const currentValue = computed(() => Number(balance.value?.totalValue ?? 0));
const newValue = computed(() => (unitCost.value === '' ? null : Number(balance.value?.quantity ?? 0) * Number(unitCost.value)));

// Stock the business already had when it started belongs in opening balances (equity), not in a revaluation (profit or loss).
const uncostedAllowed = computed(() => session.hasFeature('finance.ledger') && session.can(['accounts.view', 'opening_balances.manage', 'periods.close', 'costing.view']));
const uncosted = useApiQuery(['finance', 'uncosted'], () => api.get<{ data: { openingBalancesPosted: boolean } }>('/finance/inventory/uncosted').then((r) => r.data), { enabled: () => open.value && uncostedAllowed.value });
const suggestOpening = computed(() => uncosted.data.value?.openingBalancesPosted === false && currentValue.value <= 0 && session.can('opening_balances.manage'));

const save = useApiMutation(
  () => api.post('/finance/inventory/revalue', { productId: chosenId.value, locationId: locationId.value ?? undefined, unitCost: unitCost.value, reason: reason.value }),
  { success: 'Stock revalued', invalidate: [['product'], ['products'], ['finance'], ['dashboard']], onSuccess: () => (open.value = false) },
);
watch(save.error, (e) => (errors.value = fieldErrors(e)));
function submit() {
  errors.value = {};
  if (unitCost.value === '') errors.value.unitCost = 'Enter the cost of one unit';
  if (!reason.value.trim()) errors.value.reason = 'Say why, for the audit log';
  if (Object.keys(errors.value).length) return;
  save.mutate(undefined);
}
</script>

<template>
  <UiModal v-model:open="open" title="Revalue stock" description="Set what one unit really cost. The stock's value changes and the difference is posted to inventory adjustment." size="sm">
    <form id="revalue-form" class="ui-stack" @submit.prevent="submit">
      <UiFormField v-if="choices && choices.length > 1" label="Product"><template #default="{ id }"><UiSelect :id="id" v-model="chosenId" :options="choices.map((c) => ({ value: c.productId, label: c.name }))" /></template></UiFormField>
      <UiFormField v-if="stocked.length > 1" label="Location"><template #default="{ id }"><UiSelect :id="id" v-model="locationId" :options="stocked.map((b) => ({ value: b.locationId, label: `${b.locationName} (${formatQuantity(b.quantity)} on hand)` }))" /></template></UiFormField>
      <p v-if="product.data.value && !balance" class="muted">{{ product.data.value.name }} has no stock on hand, so there is nothing to revalue.</p>
      <template v-else-if="balance">
        <dl class="kv">
          <dt>Product</dt><dd>{{ product.data.value?.name }}</dd>
          <dt>On hand</dt><dd>{{ formatQuantity(balance.quantity) }} at {{ balance.locationName }}</dd>
          <dt>Cost per unit now</dt><dd>{{ Number(balance.averageCost ?? 0) > 0 ? formatMoney(balance.averageCost, session.currency) : 'None' }}</dd>
          <dt>Value now</dt><dd>{{ formatMoney(currentValue, session.currency) }}</dd>
        </dl>
        <UiAlert v-if="suggestOpening" tone="info">
          If you already had this stock when you started using the app, value it in <RouterLink to="/finance/closing?value=uncosted" @click="open = false">opening balances</RouterLink> instead, so it isn't counted as profit.
        </UiAlert>
        <UiFormField label="New cost per unit" required :error="errors.unitCost"><template #default="{ id, invalid }"><UiCurrencyInput :id="id" v-model="unitCost" :currency="session.currency" :invalid="invalid" autofocus /></template></UiFormField>
        <UiFormField label="Reason" required hint="Kept in the audit log" :error="errors.reason"><template #default="{ id, invalid }"><UiTextInput :id="id" v-model="reason" :invalid="invalid" placeholder="e.g. Cost missing when the stock was added" /></template></UiFormField>
        <p v-if="newValue !== null" class="muted">
          New value {{ formatMoney(newValue, session.currency) }}
          ({{ newValue - currentValue >= 0 ? '+' : '' }}{{ formatMoney(newValue - currentValue, session.currency) }}).
        </p>
      </template>
    </form>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" type="submit" form="revalue-form" :disabled="!balance" :loading="save.isPending.value">Revalue</UiButton>
    </template>
  </UiModal>
</template>

<style scoped>
.kv { display: grid; grid-template-columns: auto 1fr; gap: var(--space-1) var(--space-4); margin: 0; }
.kv dt { color: var(--text-muted); }
.kv dd { margin: 0; text-align: right; font-variant-numeric: tabular-nums; }
</style>
