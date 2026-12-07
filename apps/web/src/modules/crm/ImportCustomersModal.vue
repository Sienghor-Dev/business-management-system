<script setup lang="ts">
import { ref } from 'vue';
import { FileUp } from 'lucide-vue-next';
import { useQueryClient } from '@tanstack/vue-query';
import { UiAlert, UiButton, UiModal, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useSession } from '@/app/session';

/** Import customers from a CSV file: checked first, then saved all at once (nothing is saved if a row is wrong). */
const open = defineModel<boolean>('open', { required: true });
interface Result { total: number; valid: number; create: number; errors: { line: number; message: string }[]; imported: boolean }
const csv = ref('');
const fileName = ref('');
const result = ref<Result | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const toast = useToast();
const qc = useQueryClient();
const session = useSession();
const TEMPLATE = 'name,phone,email,birthday,tags,notes\nSok Dara,012 345 678,dara@example.com,1990-05-31,"VIP, wholesale",Prefers delivery\n';

async function onFile(e: Event) {
  const f = (e.target as HTMLInputElement).files?.[0];
  if (!f) return;
  fileName.value = f.name;
  csv.value = await f.text();
  await run(true);
}
async function run(dryRun: boolean) {
  busy.value = true;
  error.value = null;
  try {
    result.value = (await api.post<{ data: Result }>('/customers/import', { csv: csv.value, dryRun })).data;
    if (!dryRun && result.value.imported) {
      toast.success('Customers imported', `${result.value.create} added`);
      qc.invalidateQueries({ queryKey: [session.organizationId, 'customers'] });
      open.value = false;
      csv.value = '';
      fileName.value = '';
      result.value = null;
    }
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}
function downloadTemplate() {
  const url = URL.createObjectURL(new Blob([TEMPLATE], { type: 'text/csv' }));
  Object.assign(document.createElement('a'), { href: url, download: 'customers-template.csv' }).click();
}
</script>
<template>
  <UiModal v-model:open="open" title="Import customers" description="Upload a CSV file. Every row is checked before anything is saved." size="lg">
    <div class="ui-stack">
      <label class="drop">
        <FileUp />
        <span><strong>{{ fileName || 'Choose a CSV file' }}</strong><br /><span class="muted">Columns: name (required), phone, email, birthday (YYYY-MM-DD), tags (separated by commas), notes, code, address, tax_id</span></span>
        <input type="file" accept=".csv,text/csv" class="sr-only" aria-label="CSV file" @change="onFile" />
      </label>
      <button type="button" class="ui-link-button" @click="downloadTemplate">Download template</button>
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <template v-if="result">
        <UiAlert v-if="!result.errors.length" tone="success" title="Ready to import">{{ result.create }} new customer{{ result.create === 1 ? '' : 's' }}.</UiAlert>
        <UiAlert v-else tone="danger" :title="`${result.errors.length} problem${result.errors.length > 1 ? 's' : ''} found`">Fix these rows and upload again. Nothing has been imported.</UiAlert>
        <ul v-if="result.errors.length" class="errors">
          <li v-for="e in result.errors.slice(0, 50)" :key="e.line + e.message"><span class="mono">Line {{ e.line }}</span> {{ e.message }}</li>
        </ul>
      </template>
    </div>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" :disabled="!result || !!result.errors.length || !result.create" :loading="busy" @click="run(false)">Import {{ result?.create || '' }} customers</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.drop { display: flex; gap: var(--space-4); align-items: center; padding: var(--space-5); border: 1.5px dashed var(--border-strong); border-radius: var(--radius-lg); cursor: pointer; transition: border-color var(--duration-fast), background-color var(--duration-fast); }
@media (hover: hover) { .drop:hover { border-color: var(--primary); background: var(--primary-soft); } }
.drop > svg { width: 28px; height: 28px; flex-shrink: 0; color: var(--primary); }
.errors { margin: 0; padding: 0; list-style: none; max-height: 240px; overflow: auto; display: grid; gap: 4px; font-size: var(--text-sm); }
.errors .mono { color: var(--text-muted); margin-right: var(--space-2); }
</style>
