<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { CalendarDays, Coins, Copy, Gift, Link2, Pencil, Receipt, Send, ShoppingBag, ShoppingCart, TrendingUp, Unlink, Wallet } from 'lucide-vue-next';
import {
  UiButton, UiCard, UiCheckbox, UiCurrencyInput, UiDataTable, UiDatePicker, UiEmptyState, UiFormField, UiMetricCard, UiModal, UiPageHeader, UiPagination, UiPermissionGate,
  UiSelect, UiSkeleton, UiStatusBadge, UiTabs, UiTextInput, UiTextarea, formatDate, formatDateTime, formatMoney, formatQuantity, useToast,
} from '@bms/ui';
import { api, errorMessage, type Paged } from '@/app/api';
import { today, useCashAccounts } from '@/app/finance';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { CustomerGroup, CustomerMessage, CustomerProfile, LoyaltyEntry, SaleSummary } from '@/app/types';
import CustomerFormDrawer from './CustomerFormDrawer.vue';
import { useMessageSender } from './telegram';

const route = useRoute();
const router = useRouter();
const session = useSession();
const id = computed(() => String(route.params.id));
const money = (v: string | number | null | undefined) => formatMoney(v ?? 0, session.currency);
const loyaltyOn = computed(() => session.hasFeature('crm.loyalty'));
const credit = computed(() => session.hasFeature('finance.receivables') && session.can('customers.view'));

const profile = useApiQuery(computed(() => ['customers', id.value]), () => api.get<{ data: CustomerProfile }>(`/customers/${id.value}`).then((r) => r.data));
const c = computed(() => profile.data.value?.customer);
const stats = computed(() => profile.data.value?.stats);

const tab = ref('purchases');
const tabs = computed(() => [
  { key: 'purchases', label: 'Purchases', count: stats.value?.visits },
  ...(loyaltyOn.value ? [{ key: 'points', label: 'Points' }] : []),
  ...(credit.value ? [{ key: 'credit', label: 'Credit' }] : []),
]);

// Purchases: the sales list, filtered to this customer.
const salesPage = ref(1);
const sales = useApiQuery(
  computed(() => ['sales', 'customer', id.value, salesPage.value]),
  () => api.get<Paged<SaleSummary>>('/sales', { customerId: id.value, page: salesPage.value, pageSize: 10 }),
  { enabled: () => tab.value === 'purchases' && session.can(['sales.view', 'sales.view_all']), keepPrevious: true },
);

// Points history and manual adjustments.
const pointsPage = ref(1);
const history = useApiQuery(
  computed(() => ['customers', id.value, 'loyalty', pointsPage.value]),
  () => api.get<Paged<LoyaltyEntry>>(`/customers/${id.value}/loyalty`, { page: pointsPage.value, pageSize: 15 }),
  { enabled: () => tab.value === 'points' && loyaltyOn.value, keepPrevious: true },
);
const typeLabel: Record<LoyaltyEntry['type'], string> = { earn: 'Earned', redeem: 'Used', earn_reversal: 'Taken back', redeem_reversal: 'Given back', adjustment: 'Adjusted' };
const adjustOpen = ref(false);
const adjust = reactive({ direction: 'add' as 'add' | 'remove', points: '', reason: '' });
watch(adjustOpen, (o) => o && Object.assign(adjust, { direction: 'add', points: '', reason: '' }));
const saveAdjust = useApiMutation(
  () => api.post(`/customers/${id.value}/loyalty/adjustments`, { points: (adjust.direction === 'remove' ? -1 : 1) * Math.abs(Math.trunc(Number(adjust.points))), reason: adjust.reason }),
  { success: 'Points updated', invalidate: [['customers']], onSuccess: () => (adjustOpen.value = false) },
);

// Credit (Finance): credit sales and payments received against them.
interface Statement { sales: { id: string; saleNo: string; date: string; total: string; balanceDue: string; status: string }[]; payments: { paymentNo: string; paymentDate: string; amount: string }[] }
const statement = useApiQuery(computed(() => ['finance', 'statement', id.value]), () => api.get<{ data: Statement }>(`/finance/customers/${id.value}`).then((r) => r.data), { enabled: () => tab.value === 'credit' && credit.value });
const cash = useCashAccounts();
const payFor = ref<{ id: string; saleNo: string; balanceDue: string } | null>(null);
const pay = reactive({ cashAccountId: null as string | null, amount: '', paymentDate: today(session.timezone), reference: '' });
watch(payFor, (s) => s && Object.assign(pay, { cashAccountId: cash.data.value?.find((a) => a.accountKind === 'cash')?.id ?? null, amount: String(Number(s.balanceDue)), paymentDate: today(session.timezone), reference: '' }));
const receive = useApiMutation(() => api.post('/finance/customer-payments', { saleId: payFor.value!.id, ...pay, reference: pay.reference || null }), { success: 'Payment received', invalidate: [['finance'], ['customers']], onSuccess: () => (payFor.value = null) });

const editOpen = ref(false);
const toast = useToast();

// Groups (Pro): tick the groups this customer belongs to.
const allGroups = useApiQuery(['customer-groups'], () => api.get<{ data: CustomerGroup[] }>('/customer-groups').then((r) => r.data), { enabled: () => session.hasFeature('crm.groups') });
const memberOf = computed(() => new Set((profile.data.value?.groups ?? []).map((g) => g.id)));
const savingGroups = ref(false);
async function toggleGroup(groupId: string, on: boolean) {
  const ids = new Set(memberOf.value);
  if (on) ids.add(groupId);
  else ids.delete(groupId);
  savingGroups.value = true;
  try {
    await api.put(`/customers/${id.value}/groups`, { groupIds: [...ids] });
    await Promise.all([profile.refetch(), allGroups.refetch()]);
  } catch (e) {
    toast.error('Groups not saved', errorMessage(e));
  } finally {
    savingGroups.value = false;
  }
}

// Telegram (Pro): the customer's personal link to join, and a message to them alone.
const messaging = computed(() => session.hasFeature('crm.messaging'));
const tgLink = ref<string | null>(null);
async function getLink() {
  try {
    const r = (await api.get<{ data: { link: string; linked: boolean } }>(`/customers/${id.value}/telegram-link`)).data;
    tgLink.value = r.link;
  } catch (e) {
    toast.error('No link', errorMessage(e));
  }
}
async function copyLink() {
  try {
    await navigator.clipboard.writeText(tgLink.value!);
    toast.success('Link copied', 'Send it to the customer; they press Start in Telegram.');
  } catch {
    toast.info('Copy the link', tgLink.value!);
  }
}
async function unlinkTelegram() {
  try {
    await api.post(`/customers/${id.value}/telegram/unlink`);
    await profile.refetch();
  } catch (e) {
    toast.error('Not unlinked', errorMessage(e));
  }
}
const messageOpen = ref(false);
const messageBody = ref('');
const sender = useMessageSender();
const creatingMessage = ref(false);
async function sendMessage() {
  creatingMessage.value = true;
  try {
    const m = (await api.post<{ data: CustomerMessage }>('/customer-messages', { body: messageBody.value.trim(), audience: { kind: 'customer', customerId: id.value } })).data;
    const done = await sender.send(m.id);
    if (done.sent) toast.success('Message sent');
    else toast.error('Message not delivered', done.failures?.[0]?.error ?? undefined);
    messageOpen.value = false;
    messageBody.value = '';
    await profile.refetch();
  } catch (e) {
    toast.error('Message not sent', errorMessage(e));
  } finally {
    creatingMessage.value = false;
  }
}
const sinceDays = (iso: string | null | undefined) => (iso ? Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 86_400_000)) : null);
const lastVisitHint = computed(() => {
  const d = sinceDays(stats.value?.lastVisit);
  return d === null ? 'No purchases yet' : d === 0 ? 'Today' : d === 1 ? 'Yesterday' : `${d} days ago`;
});
const birthdaySoon = computed(() => {
  const b = c.value?.birthday;
  if (!b) return false;
  const now = new Date();
  const next = new Date(now.getFullYear(), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)));
  if (next < new Date(now.getFullYear(), now.getMonth(), now.getDate())) next.setFullYear(now.getFullYear() + 1);
  return (next.getTime() - now.getTime()) / 86_400_000 <= 14;
});
</script>
<template>
  <div class="page">
    <UiSkeleton v-if="profile.isLoading.value" height="320px" />
    <template v-else-if="c && stats">
      <UiPageHeader :title="c.name" :breadcrumbs="[{ label: 'Customers', to: '/customers' }, { label: c.name }]">
        <template #actions>
          <UiPermissionGate permission="sales.create"><UiButton :icon="ShoppingCart" @click="router.push({ path: '/pos', query: { customerId: c.id } })">New sale</UiButton></UiPermissionGate>
          <UiPermissionGate permission="customers.manage"><UiButton variant="primary" :icon="Pencil" @click="editOpen = true">Edit</UiButton></UiPermissionGate>
        </template>
      </UiPageHeader>

      <div class="who">
        <span v-if="c.phone"><a :href="`tel:${c.phone}`">{{ c.phone }}</a></span>
        <span v-if="c.email"><a :href="`mailto:${c.email}`">{{ c.email }}</a></span>
        <span v-if="c.birthday" :class="{ soon: birthdaySoon }"><CalendarDays aria-hidden="true" /> {{ formatDate(c.birthday) }}<template v-if="birthdaySoon"> · birthday soon</template></span>
        <UiStatusBadge v-if="!c.active" status="inactive" />
        <span v-for="t in c.tags" :key="t" class="tag">{{ t }}</span>
      </div>
      <p v-if="c.notes" class="notes">{{ c.notes }}</p>

      <div class="metrics">
        <UiMetricCard label="Total spent" :value="Number(stats.totalSpent)" :format="money" :icon="TrendingUp" hint="Net of refunds" />
        <UiMetricCard label="Visits" :value="stats.visits" :icon="ShoppingBag" :hint="stats.firstVisit ? `Since ${formatDate(stats.firstVisit)}` : 'No purchases yet'" tone="info" />
        <UiMetricCard label="Average basket" :value="Number(stats.averageBasket)" :format="money" :icon="Receipt" :hint="lastVisitHint" tone="neutral" />
        <UiMetricCard v-if="profile.data.value?.loyalty" label="Points" :value="c.loyaltyPoints" :icon="Coins" :hint="`Worth ${money(c.loyaltyPoints * Number(profile.data.value.loyalty.pointValue))}`" tone="warning" />
        <UiMetricCard v-if="stats.balanceDue !== undefined" label="Owes" :value="Number(stats.balanceDue)" :format="money" :icon="Wallet" :tone="Number(stats.balanceDue) > 0 ? 'danger' : 'success'" />
      </div>

      <div class="layout">
        <UiCard flush :padded="false" class="main">
          <div class="tabs"><UiTabs v-model="tab" :tabs="tabs" /></div>

          <template v-if="tab === 'purchases'">
            <UiDataTable
              :columns="[{ key: 'saleNo', label: 'Sale' }, { key: 'completedAt', label: 'Date' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'status', label: 'Status', hideBelow: 'sm' }]"
              :rows="sales.data.value?.data" :loading="sales.isFetching.value" clickable @row-click="(s) => router.push(`/sales/${s.id}`)"
            >
              <template #cell-saleNo="{ row }"><span class="cell-title mono">{{ row.saleNo }}</span><div class="cell-sub">{{ row.lineCount }} item line{{ row.lineCount === 1 ? '' : 's' }}<template v-if="row.loyaltyPointsEarned"> · +{{ row.loyaltyPointsEarned }} points</template></div></template>
              <template #cell-completedAt="{ row }">{{ formatDateTime(row.completedAt, session.timezone) }}</template>
              <template #cell-total="{ row }"><span class="tabular" :class="{ strike: row.status === 'voided' }">{{ money(row.total) }}</span><div v-if="Number(row.refundedTotal)" class="cell-sub num-neg">−{{ money(row.refundedTotal) }} refunded</div></template>
              <template #cell-status="{ row }"><UiStatusBadge :status="row.status" /></template>
              <template #empty><UiEmptyState :icon="ShoppingBag" title="No purchases yet" :description="`Choose ${c.name} at the till and their purchases appear here.`" compact /></template>
            </UiDataTable>
            <UiPagination v-if="(sales.data.value?.meta.total ?? 0) > 10" v-model:page="salesPage" :page-size="10" :total="sales.data.value!.meta.total" />
          </template>

          <template v-else-if="tab === 'points'">
            <div class="bar">
              <span class="muted">Balance <strong class="tabular">{{ c.loyaltyPoints.toLocaleString() }}</strong> points<template v-if="profile.data.value?.loyalty && !profile.data.value.loyalty.enabled"> · loyalty is switched off</template></span>
              <UiPermissionGate permission="loyalty.manage"><UiButton size="sm" :icon="Gift" @click="adjustOpen = true">Adjust points</UiButton></UiPermissionGate>
            </div>
            <UiDataTable
              :columns="[{ key: 'createdAt', label: 'When' }, { key: 'type', label: 'What' }, { key: 'points', label: 'Points', align: 'right' }, { key: 'balanceAfter', label: 'Balance', align: 'right', hideBelow: 'sm' }]"
              :rows="history.data.value?.data" :loading="history.isFetching.value"
            >
              <template #cell-createdAt="{ row }">{{ formatDateTime(row.createdAt, session.timezone) }}</template>
              <template #cell-type="{ row }">
                {{ typeLabel[row.type as LoyaltyEntry['type']] }}
                <div class="cell-sub"><RouterLink v-if="row.saleId" :to="`/sales/${row.saleId}`" class="mono">{{ row.refundNo ?? row.saleNo }}</RouterLink><template v-if="row.note">{{ row.saleId ? ' · ' : '' }}{{ row.note }}</template><template v-if="row.type === 'adjustment' && row.createdByName"> · {{ row.createdByName }}</template></div>
              </template>
              <template #cell-points="{ row }"><strong class="tabular" :class="row.points > 0 ? 'num-pos' : 'num-neg'">{{ row.points > 0 ? '+' : '' }}{{ row.points.toLocaleString() }}</strong></template>
              <template #cell-balanceAfter="{ row }"><span class="tabular">{{ row.balanceAfter.toLocaleString() }}</span></template>
              <template #empty><UiEmptyState :icon="Coins" title="No points yet" description="Points appear here after a purchase with this customer selected at the till." compact /></template>
            </UiDataTable>
            <UiPagination v-if="(history.data.value?.meta.total ?? 0) > 15" v-model:page="pointsPage" :page-size="15" :total="history.data.value!.meta.total" />
          </template>

          <template v-else-if="tab === 'credit'">
            <UiDataTable
              :columns="[{ key: 'saleNo', label: 'Credit sale' }, { key: 'date', label: 'Date' }, { key: 'total', label: 'Total', align: 'right' }, { key: 'balanceDue', label: 'Due', align: 'right' }, { key: 'act', label: '' }]"
              :rows="statement.data.value?.sales" :loading="statement.isFetching.value" empty-title="No credit sales"
            >
              <template #cell-saleNo="{ row }"><RouterLink :to="`/sales/${row.id}`" class="mono">{{ row.saleNo }}</RouterLink></template>
              <template #cell-date="{ row }">{{ formatDate(row.date) }}</template>
              <template #cell-total="{ row }">{{ money(row.total) }}</template>
              <template #cell-balanceDue="{ row }"><span :class="{ subtle: !Number(row.balanceDue) }">{{ money(row.balanceDue) }}</span></template>
              <template #cell-act="{ row }"><UiPermissionGate permission="customers.manage"><UiButton v-if="Number(row.balanceDue) > 0 && row.status === 'completed'" size="sm" @click="payFor = row">Receive</UiButton></UiPermissionGate></template>
            </UiDataTable>
          </template>
        </UiCard>

        <div class="side ui-stack">
        <UiCard v-if="messaging" title="Telegram">
          <div class="tg">
            <template v-if="c.telegramLinked">
              <p class="tg__state"><Send aria-hidden="true" /> Joined your bot. Receipts and messages reach them on Telegram.</p>
              <div class="tg__actions">
                <UiPermissionGate permission="customers.message"><UiButton size="sm" variant="primary" :icon="Send" @click="messageOpen = true">Send message</UiButton></UiPermissionGate>
                <UiPermissionGate :permission="['customers.manage', 'customers.message']"><UiButton size="sm" variant="ghost" :icon="Unlink" @click="unlinkTelegram">Unlink</UiButton></UiPermissionGate>
              </div>
            </template>
            <template v-else>
              <p class="muted">Not on Telegram yet. Send them their personal link: they press Start and are linked to this profile.</p>
              <div v-if="tgLink" class="tg__link"><UiTextInput :model-value="tgLink" readonly aria-label="Personal Telegram link" /><UiButton size="sm" :icon="Copy" @click="copyLink">Copy</UiButton></div>
              <div v-else><UiButton size="sm" :icon="Link2" @click="getLink">Get link</UiButton></div>
            </template>
          </div>
        </UiCard>
        <UiCard v-if="session.hasFeature('crm.groups') && allGroups.data.value?.length" title="Groups">
          <div v-if="session.can('customers.manage')" class="groups">
            <UiCheckbox v-for="g in allGroups.data.value" :key="g.id" :model-value="memberOf.has(g.id)" :label="g.name" :disabled="savingGroups" @update:model-value="(v: boolean) => toggleGroup(g.id, v)" />
          </div>
          <div v-else class="who">
            <span v-for="g in profile.data.value?.groups ?? []" :key="g.id" class="tag">{{ g.name }}</span>
            <span v-if="!profile.data.value?.groups?.length" class="muted">In no group.</span>
          </div>
        </UiCard>
        <UiCard title="Buys most">
          <ol v-if="profile.data.value?.topProducts.length" class="top">
            <li v-for="(p, i) in profile.data.value.topProducts" :key="p.productId">
              <span class="top__rank">{{ i + 1 }}</span>
              <RouterLink :to="`/products/${p.productId}`" class="top__name">{{ p.name }}</RouterLink>
              <span class="tabular muted">{{ formatQuantity(p.quantity) }}</span>
            </li>
          </ol>
          <p v-else class="muted">Their favourite products show here after a few purchases.</p>
        </UiCard>
        </div>
      </div>

      <CustomerFormDrawer v-model:open="editOpen" :customer="c" />

      <UiModal v-model:open="messageOpen" :title="`Message ${c.name} on Telegram`" size="sm">
        <UiFormField label="Message" :hint="`${messageBody.length} / 4000`"><template #default="{ id: fid }"><UiTextarea :id="fid" v-model="messageBody" :rows="5" maxlength="4000" /></template></UiFormField>
        <template #footer><UiButton @click="messageOpen = false">Cancel</UiButton><UiButton variant="primary" :icon="Send" :disabled="!messageBody.trim()" :loading="creatingMessage" @click="sendMessage">Send</UiButton></template>
      </UiModal>

      <UiModal v-model:open="adjustOpen" :title="`Adjust ${c.name}'s points`" size="sm">
        <form id="adjust-form" class="ui-stack" @submit.prevent="saveAdjust.mutate(undefined)">
          <div class="form-grid">
            <UiFormField label="Change"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="adjust.direction" :options="[{ value: 'add', label: 'Add points' }, { value: 'remove', label: 'Remove points' }]" /></template></UiFormField>
            <UiFormField label="Points" required><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="adjust.points" inputmode="numeric" /></template></UiFormField>
          </div>
          <UiFormField label="Reason" required hint="Kept on the points history."><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="adjust.reason" placeholder="e.g. Welcome bonus" /></template></UiFormField>
        </form>
        <template #footer>
          <UiButton @click="adjustOpen = false">Cancel</UiButton>
          <UiButton variant="primary" type="submit" form="adjust-form" :disabled="!(Math.trunc(Number(adjust.points)) > 0) || !adjust.reason.trim()" :loading="saveAdjust.isPending.value">Save</UiButton>
        </template>
      </UiModal>

      <UiModal :open="!!payFor" :title="`Receive payment for ${payFor?.saleNo}`" size="sm" @update:open="(v) => !v && (payFor = null)">
        <div class="ui-stack">
          <UiFormField label="Into"><template #default="{ id: fid }"><UiSelect :id="fid" v-model="pay.cashAccountId" :options="cash.options.value" /></template></UiFormField>
          <div class="form-grid">
            <UiFormField label="Amount"><template #default="{ id: fid }"><UiCurrencyInput :id="fid" v-model="pay.amount" :currency="session.currency" /></template></UiFormField>
            <UiFormField label="Date"><template #default="{ id: fid }"><UiDatePicker :id="fid" v-model="pay.paymentDate" /></template></UiFormField>
          </div>
          <UiFormField label="Reference"><template #default="{ id: fid }"><UiTextInput :id="fid" v-model="pay.reference" /></template></UiFormField>
        </div>
        <template #footer><UiButton @click="payFor = null">Cancel</UiButton><UiButton variant="primary" :disabled="!pay.cashAccountId || !pay.amount" :loading="receive.isPending.value" @click="receive.mutate(undefined)">Receive</UiButton></template>
      </UiModal>
    </template>
  </div>
</template>
<style scoped>
.who { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2) var(--space-4); margin-top: calc(var(--space-2) * -1); color: var(--text-muted); }
.who > span { display: inline-flex; align-items: center; gap: 6px; }
.who svg { width: 14px; height: 14px; }
.who .soon { color: var(--warning-text); font-weight: var(--weight-medium); }
.tag { padding: 2px 10px; border-radius: 99px; background: var(--primary-soft); box-shadow: inset 0 0 0 1px var(--primary-soft-border); color: var(--primary-text); font-size: var(--text-sm); font-weight: var(--weight-medium); }
.notes { margin: 0; padding: var(--space-3) var(--space-4); border-left: 3px solid var(--border-strong); background: var(--surface-sunken); border-radius: 0 var(--radius-md) var(--radius-md) 0; color: var(--text-muted); white-space: pre-line; }
.metrics { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--space-4); }
@media (max-width: 640px) { .metrics { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-3); } }
.layout { display: grid; grid-template-columns: minmax(0, 1fr) 300px; gap: var(--space-4); align-items: start; }
.tabs { padding: var(--space-2) var(--space-4) 0; border-bottom: 1px solid var(--border); }
.bar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border); }
.strike { text-decoration: line-through; color: var(--text-subtle); }
.tg { display: flex; flex-direction: column; gap: var(--space-3); }
.tg p { margin: 0; }
.tg__state { display: flex; gap: var(--space-2); align-items: flex-start; }
.tg__state svg { width: 16px; height: 16px; flex: none; margin-top: 3px; color: var(--primary-text); }
.tg__actions, .tg__link { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.tg__link > :first-child { flex: 1; min-width: 0; }
.groups { display: flex; flex-direction: column; gap: var(--space-2); }
.top { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-3); }
.top li { display: grid; grid-template-columns: 24px minmax(0, 1fr) auto; align-items: center; gap: var(--space-3); }
.top__rank { display: grid; place-items: center; width: 24px; height: 24px; border-radius: 99px; background: var(--surface-sunken); font-size: var(--text-xs, 12px); font-weight: var(--weight-semibold); color: var(--text-muted); }
.top__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
@media (max-width: 1024px) { .layout { grid-template-columns: 1fr; } }
</style>
