<script setup lang="ts">
import { computed, reactive, ref } from 'vue';
import { Copy, Send, Unplug } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCard, UiDataTable, UiEmptyState, UiFormField, UiPageHeader, UiSelect, UiSkeleton, UiStatusBadge, UiTextInput, UiTextarea, formatDateTime, useConfirm, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { fieldErrors, useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import type { CustomerGroup, CustomerMessage, TelegramStatus } from '@/app/types';
import { useMessageSender } from './telegram';

/**
 * Telegram (Pro): connect the business's own bot, invite customers (they press Start and share their phone, or
 * open their personal link), and send news and offers to everyone who joined or to a group.
 */
const session = useSession();
const toast = useToast();
const confirm = useConfirm();
const status = useApiQuery(['telegram'], () => api.get<{ data: TelegramStatus }>('/telegram').then((r) => r.data));
const s = computed(() => status.data.value);

const token = ref('');
const connect = useApiMutation(() => api.put('/telegram', { token: token.value.trim() }), {
  success: 'Telegram bot connected',
  invalidate: [['telegram'], ['customers']],
  onSuccess: () => (token.value = ''),
});
const connectErrors = computed(() => fieldErrors(connect.error.value));
async function disconnect() {
  const r = await confirm({ title: `Disconnect @${s.value?.username}?`, message: 'Customers stop getting messages, and must join again if you connect a bot later.', confirmLabel: 'Disconnect', tone: 'danger' });
  if (!r.confirmed) return;
  await api.delete('/telegram');
  await status.refetch();
}
async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Link copied');
  } catch {
    toast.info('Copy the link', text);
  }
}

// A new message
const groups = useApiQuery(['customer-groups'], () => api.get<{ data: CustomerGroup[] }>('/customer-groups').then((r) => r.data), { enabled: () => !!s.value?.connected && session.hasFeature('crm.groups') });
const draft = reactive({ to: 'all', body: '' });
const toOptions = computed(() => [
  { value: 'all', label: `Everyone who joined (${s.value?.linkedCount ?? 0})` },
  ...(groups.data.value ?? []).map((g) => ({ value: g.id, label: `${g.name} (${g.telegramCount} on Telegram)`, disabled: !g.telegramCount })),
]);
const sender = useMessageSender();
const creating = ref(false);
async function sendNew() {
  creating.value = true;
  try {
    const audience = draft.to === 'all' ? { kind: 'all' } : { kind: 'group', groupId: draft.to };
    const m = (await api.post<{ data: CustomerMessage }>('/customer-messages', { body: draft.body.trim(), audience })).data;
    sender.progress.value = m;
    creating.value = false;
    const done = await sender.send(m.id);
    draft.body = '';
    if (done.failed) toast.warning(`Sent to ${done.sent} of ${done.total}`, `${done.failed} could not get it (blocked the bot or left Telegram).`);
    else toast.success(`Sent to ${done.sent} customer${done.sent === 1 ? '' : 's'}`);
    await Promise.all([history.refetch(), status.refetch()]);
  } catch (e) {
    toast.error('Message not sent', errorMessage(e));
  } finally {
    creating.value = false;
  }
}
const history = useApiQuery(['customer-messages'], () => api.get<{ data: CustomerMessage[] }>('/customer-messages').then((r) => r.data), { enabled: () => !!s.value?.connected });
async function resume(m: CustomerMessage) {
  try {
    await sender.send(m.id);
    await history.refetch();
  } catch (e) {
    toast.error('Message not sent', errorMessage(e));
  }
}
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="Telegram" description="Send receipts, news and offers to customers on Telegram, through your business's own bot." :breadcrumbs="[{ label: 'Customers', to: '/customers' }, { label: 'Telegram' }]" />
    <UiSkeleton v-if="status.isLoading.value" height="200px" />
    <div v-else class="ui-stack">
      <UiCard v-if="!s?.connected" title="Connect your bot" description="Free on Telegram. Customers see your business's name and picture.">
        <ol class="steps">
          <li>In Telegram, open <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> and send <code>/newbot</code>.</li>
          <li>Give it your business's name, then a username ending in “bot”, e.g. <code>cornercafe_bot</code>.</li>
          <li>BotFather answers with a token. Paste it here.</li>
        </ol>
        <form @submit.prevent="connect.mutate(undefined)">
          <UiFormField label="Bot token" :error="connectErrors.token" hint="Kept encrypted. Only this business's messages use it."><template #default="{ id }">
            <div class="copy"><UiTextInput :id="id" v-model="token" autocomplete="off" placeholder="123456789:AA…" /><UiButton variant="primary" type="submit" :disabled="!token.trim()" :loading="connect.isPending.value">Connect</UiButton></div>
          </template></UiFormField>
        </form>
        <UiAlert v-if="connect.error.value && !connectErrors.token" tone="danger">{{ errorMessage(connect.error.value) }}</UiAlert>
      </UiCard>

      <template v-else>
        <UiCard title="Your bot">
          <div class="bot">
            <div class="bot__name"><Send aria-hidden="true" /><strong>@{{ s.username }}</strong><UiStatusBadge tone="success" label="Connected" dot /></div>
            <p class="muted">{{ s.linkedCount }} customer{{ s.linkedCount === 1 ? ' has' : 's have' }} joined.</p>
            <UiFormField label="Link for customers" hint="Print it or show it at the counter (Telegram can turn it into a QR code). Customers press Start and share their phone number; they are matched to their profile by phone, or added."><template #default="{ id }">
              <div class="copy"><UiTextInput :id="id" :model-value="s.joinLink ?? ''" readonly /><UiButton :icon="Copy" @click="copy(s.joinLink!)">Copy</UiButton></div>
            </template></UiFormField>
            <p class="muted small">To link one customer, open their profile and send them their personal link. Customers send /stop to the bot to stop messages.</p>
            <div><UiButton variant="ghost" class="danger-text disconnect" :icon="Unplug" @click="disconnect">Disconnect</UiButton></div>
          </div>
        </UiCard>

        <UiCard v-if="session.can('customers.message')" title="New message">
          <form class="ui-stack" @submit.prevent="sendNew">
            <UiFormField label="To"><template #default="{ id }"><UiSelect :id="id" v-model="draft.to" :options="toOptions" /></template></UiFormField>
            <UiFormField label="Message" :hint="`${draft.body.length} / 4000`"><template #default="{ id }"><UiTextarea :id="id" v-model="draft.body" :rows="5" maxlength="4000" placeholder="e.g. This weekend: 20% off all drinks. See you soon!" /></template></UiFormField>
            <div class="send">
              <span v-if="sender.sending.value && sender.progress.value" class="muted" role="status">Sending… {{ sender.progress.value.sent + sender.progress.value.failed }} of {{ sender.progress.value.total }}</span>
              <UiButton variant="primary" type="submit" :icon="Send" :disabled="!draft.body.trim() || !s.linkedCount" :loading="creating || sender.sending.value">Send</UiButton>
            </div>
          </form>
        </UiCard>

        <UiCard v-if="session.can('customers.message')" title="Sent" flush>
          <UiDataTable :columns="[{ key: 'body', label: 'Message' }, { key: 'audience', label: 'To', hideBelow: 'sm' }, { key: 'sent', label: 'Delivered', align: 'right' }]" :rows="history.data.value" :loading="history.isFetching.value">
            <template #cell-body="{ row }"><div class="cell-title clamp">{{ row.body }}</div><div class="cell-sub">{{ formatDateTime(row.createdAt, session.timezone) }}</div></template>
            <template #cell-audience="{ row }">{{ row.audience.label }}</template>
            <template #cell-sent="{ row }">
              <span class="tabular">{{ row.sent }} / {{ row.total }}</span>
              <div v-if="row.failed" class="cell-sub num-neg">{{ row.failed }} not delivered</div>
              <UiButton v-if="row.status === 'sending'" size="sm" :disabled="sender.sending.value" @click="resume(row)">Finish sending</UiButton>
            </template>
            <template #empty><UiEmptyState :icon="Send" title="No messages yet" description="Messages you send appear here with how many customers got them." compact /></template>
          </UiDataTable>
        </UiCard>
      </template>
    </div>
  </div>
</template>
<style scoped>
.steps { margin: 0 0 var(--space-4); padding-left: var(--space-5); display: flex; flex-direction: column; gap: var(--space-2); }
.bot { display: flex; flex-direction: column; gap: var(--space-3); }
.bot p { margin: 0; }
.bot__name { display: flex; align-items: center; gap: var(--space-2); }
.bot__name svg { width: 18px; height: 18px; color: var(--primary-text); }
.copy { display: flex; gap: var(--space-2); }
.copy > :first-child { flex: 1; min-width: 0; }
.send { display: flex; align-items: center; justify-content: flex-end; gap: var(--space-3); }
.small { font-size: var(--text-sm); }
.clamp { display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; white-space: pre-line; }
.danger-text { color: var(--danger-text); }
/* Ghost button: pull it left by its own padding so its icon lines up with the card text. */
.disconnect { margin-left: calc(-1 * var(--space-4)); }
</style>
