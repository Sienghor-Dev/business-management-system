<script setup lang="ts">
import { computed, ref } from 'vue';
import { FileText, Image, Paperclip, Trash2, Upload } from 'lucide-vue-next';
import { UiButton, UiSpinner, formatDateTime, useConfirm, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';

/** Supporting documents (receipts, invoices) for a finance document. */
const props = defineProps<{ entityType: 'expense' | 'purchase' | 'journal_entry'; entityId: string; canUpload?: boolean; canRemove?: boolean }>();
interface Attachment { id: string; fileName: string; contentType: string; sizeBytes: number; createdAt: string; uploadedByName: string | null }
const session = useSession();
const toast = useToast();
const confirm = useConfirm();
const key = computed(() => ['attachments', props.entityType, props.entityId]);
const q = useApiQuery(key, () => api.get<{ data: Attachment[] }>('/attachments', { entityType: props.entityType, entityId: props.entityId }).then((r) => r.data));
const input = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
async function onFiles(e: Event) {
  const files = [...((e.target as HTMLInputElement).files ?? [])];
  uploading.value = true;
  for (const f of files) {
    try {
      await api.upload(`/attachments?entityType=${props.entityType}&entityId=${props.entityId}`, f);
    } catch (err) {
      toast.error(`Could not attach ${f.name}`, errorMessage(err));
    }
  }
  uploading.value = false;
  (e.target as HTMLInputElement).value = '';
  q.refetch();
}
const remove = useApiMutation((id: string) => api.delete(`/attachments/${id}`), { success: 'Attachment removed', invalidate: [key.value] });
async function onRemove(a: Attachment) {
  if ((await confirm({ title: `Remove ${a.fileName}?`, confirmLabel: 'Remove', tone: 'danger' })).confirmed) remove.mutate(a.id);
}
const size = (b: number) => (b > 1024 * 1024 ? `${(b / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
</script>
<template>
  <div class="att">
    <div class="att__head"><Paperclip /> <strong>Attachments</strong><span v-if="q.data.value?.length" class="muted">{{ q.data.value.length }}</span>
      <template v-if="canUpload">
        <input ref="input" type="file" class="sr-only" multiple accept="application/pdf,image/png,image/jpeg,image/webp,image/heic,text/csv" @change="onFiles" />
        <UiButton size="sm" :icon="Upload" class="att__add" :loading="uploading" @click="input?.click()">Attach</UiButton>
      </template>
    </div>
    <UiSpinner v-if="q.isLoading.value" />
    <p v-else-if="!q.data.value?.length" class="muted small">No receipts or invoices attached. PDF or image, up to 10 MB.</p>
    <ul v-else class="att__list">
      <li v-for="a in q.data.value" :key="a.id">
        <component :is="a.contentType.startsWith('image/') ? Image : FileText" class="att__icon" />
        <button type="button" class="ui-link-button att__name" @click="api.open(`/attachments/${a.id}/download`)">{{ a.fileName }}</button>
        <span class="muted small">{{ size(a.sizeBytes) }} · {{ formatDateTime(a.createdAt, session.timezone) }}</span>
        <UiButton v-if="canRemove" size="sm" variant="ghost" icon-only :icon="Trash2" label="Remove" @click="onRemove(a)" />
      </li>
    </ul>
  </div>
</template>
<style scoped>
.att { border: 1px solid var(--border); border-radius: var(--radius-lg); padding: var(--space-3) var(--space-4); }
.att__head { display: flex; align-items: center; gap: var(--space-2); margin-bottom: var(--space-2); }
.att__head svg { width: 15px; height: 15px; color: var(--text-subtle); }
.att__add { margin-left: auto; }
.att__list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.att__list li { display: flex; align-items: center; gap: var(--space-2); }
.att__icon { width: 16px; height: 16px; color: var(--primary-text); flex-shrink: 0; }
.att__name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 260px; text-align: left; }
.small { font-size: var(--text-xs); }
</style>
