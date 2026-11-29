<script setup lang="ts">
import { ref } from 'vue';
import { FileUp } from 'lucide-vue-next';
import { UiAlert, UiButton, UiCheckbox, UiModal } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useQueryClient } from '@tanstack/vue-query';
import { useToast } from '@bms/ui';
import { useSession } from '@/app/session';

const open = defineModel<boolean>('open', { required: true });
interface Result { total: number; valid: number; create: number; update: number; errors: { line: number; message: string }[]; imported: boolean }
const csv = ref('');
const fileName = ref('');
const updateExisting = ref(false);
const result = ref<Result | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const toast = useToast();
const qc = useQueryClient();
const session = useSession();
const TEMPLATE = 'name,sku,barcode,category,unit,selling_price,min_stock,track_inventory,product_type,description\nCoca-Cola 330ml,COKE-330,8850000000001,Drinks > Soft Drinks,pcs,2500,12,yes,stock,\n';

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
    result.value = (await api.post<{ data: Result }>('/products/import', { csv: csv.value, dryRun, updateExisting: updateExisting.value })).data;
    if (!dryRun && result.value.imported) {
      toast.success('Import complete', `${result.value.create} created, ${result.value.update} updated`);
      qc.invalidateQueries({ queryKey: [session.organizationId, 'products'] });
      qc.invalidateQueries({ queryKey: [session.organizationId, 'categories'] });
      open.value = false;
      csv.value = '';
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
  Object.assign(document.createElement('a'), { href: url, download: 'products-template.csv' }).click();
}
</script>
<template>
  <UiModal v-model:open="open" title="Import products" description="Upload a CSV file. We'll validate every row before anything is saved." size="lg">
    <div class="ui-stack">
      <label class="drop">
        <FileUp />
        <span><strong>{{ fileName || 'Choose a CSV file' }}</strong><br /><span class="muted">Columns: name, sku, selling_price (required), barcode, category ("Parent > Child"), unit, min_stock, track_inventory, product_type, description</span></span>
        <input type="file" accept=".csv,text/csv" class="sr-only" @change="onFile" />
      </label>
      <button type="button" class="ui-link-button" @click="downloadTemplate">Download template</button>
      <UiCheckbox v-model="updateExisting" label="Update products whose SKU already exists" @update:model-value="csv && run(true)" />
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <template v-if="result">
        <UiAlert v-if="!result.errors.length" tone="success" title="Ready to import">{{ result.create }} new and {{ result.update }} updated products.</UiAlert>
        <UiAlert v-else tone="danger" :title="`${result.errors.length} problem${result.errors.length > 1 ? 's' : ''} found`">Fix these rows and upload again — nothing has been imported.</UiAlert>
        <ul v-if="result.errors.length" class="errors">
          <li v-for="e in result.errors.slice(0, 50)" :key="e.line + e.message"><span class="mono">Line {{ e.line }}</span> {{ e.message }}</li>
        </ul>
      </template>
    </div>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" :disabled="!result || !!result.errors.length || !result.total" :loading="busy" @click="run(false)">Import {{ result ? result.create + result.update : '' }} products</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.drop { display: flex; gap: var(--space-4); align-items: center; padding: var(--space-5); border: 1.5px dashed var(--border-strong); border-radius: var(--radius-lg); cursor: pointer; transition: border-color var(--duration-fast), background var(--duration-fast); }
.drop:hover { border-color: var(--primary); background: var(--primary-soft); }
.drop svg { width: 28px; height: 28px; color: var(--primary-text); flex-shrink: 0; }
.drop .muted { font-size: var(--text-sm); }
.errors { max-height: 220px; overflow: auto; margin: 0; padding: 0; list-style: none; border: 1px solid var(--border); border-radius: var(--radius-md); }
.errors li { padding: 6px 12px; border-bottom: 1px solid var(--border); font-size: var(--text-sm); }
.errors .mono { color: var(--danger-text); margin-right: 8px; }
</style>
