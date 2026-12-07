<script setup lang="ts">
import { computed, reactive, watch } from 'vue';
import { UiAlert, UiButton, UiCurrencyInput, UiDrawer, UiFormField, UiNumberInput, UiSkeleton, UiSwitch, formatMoney } from '@bms/ui';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { LoyaltySettings } from '@/app/types';

/** Loyalty rules: how much spending earns a point and what a point is worth at the till. */
const open = defineModel<boolean>('open', { required: true });
const session = useSession();
const settings = useApiQuery(['customers', 'loyalty-settings'], () => api.get<{ data: LoyaltySettings }>('/loyalty/settings').then((r) => r.data), { enabled: () => open.value });
const form = reactive({ enabled: false, spendPerPoint: '', pointValue: '', minRedeemPoints: '0' });
watch(
  () => [open.value, settings.data.value] as const,
  ([o, s]) => {
    if (o && s) Object.assign(form, { enabled: s.enabled, spendPerPoint: String(Number(s.spendPerPoint)), pointValue: String(Number(s.pointValue)), minRedeemPoints: String(s.minRedeemPoints) });
  },
  { immediate: true },
);
/** "Spend 100,000 and get 1,000 back" — the effective reward rate, as a sanity check for the owner. */
const example = computed(() => {
  const spend = Number(form.spendPerPoint);
  const value = Number(form.pointValue);
  if (!(spend > 0 && value > 0)) return null;
  const spent = spend * 100;
  return { spent: formatMoney(spent, session.currency), back: formatMoney(value * 100, session.currency), rate: String(Number(((value / spend) * 100).toFixed(2))) };
});
const save = useApiMutation(
  () => api.put('/loyalty/settings', { enabled: form.enabled, spendPerPoint: form.spendPerPoint, pointValue: form.pointValue, minRedeemPoints: Number(form.minRedeemPoints) || 0 }),
  { success: 'Loyalty rules saved', invalidate: [['customers'], ['sales']], onSuccess: () => (open.value = false) },
);
</script>
<template>
  <UiDrawer v-model:open="open" title="Loyalty rules" description="Customers with a saved profile earn points at the till and spend them as a discount." width="480px">
    <UiSkeleton v-if="settings.isLoading.value" height="220px" />
    <form v-else id="loyalty-form" class="ui-stack" @submit.prevent="save.mutate(undefined)">
      <UiSwitch v-model="form.enabled" label="Loyalty points are on" description="When off, no points are earned or used; balances are kept." />
      <div class="form-grid">
        <UiFormField label="Spend to earn 1 point" required><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.spendPerPoint" :currency="session.currency" /></template></UiFormField>
        <UiFormField label="1 point is worth" required><template #default="{ id }"><UiCurrencyInput :id="id" v-model="form.pointValue" :currency="session.currency" /></template></UiFormField>
      </div>
      <UiFormField label="Minimum points to use" hint="0 lets customers use any number of points."><template #default="{ id }"><UiNumberInput :id="id" v-model="form.minRedeemPoints" :decimals="0" /></template></UiFormField>
      <UiAlert v-if="example" tone="info" title="What customers get">Spending {{ example.spent }} earns 100 points, worth {{ example.back }} off a later purchase ({{ example.rate }}% back).</UiAlert>
      <p class="muted small">Points are earned on the amount paid after discounts. A voided sale gives back the points used and removes the points earned. A refund removes earned points in proportion.</p>
    </form>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" type="submit" form="loyalty-form" :disabled="!(Number(form.spendPerPoint) > 0 && Number(form.pointValue) > 0)" :loading="save.isPending.value">Save rules</UiButton>
    </template>
  </UiDrawer>
</template>
<style scoped>
.small { font-size: var(--text-sm); margin: 0; }
</style>
