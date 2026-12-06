<script setup lang="ts">
import { Plus, Trash2 } from 'lucide-vue-next';
import { UiButton, UiFormField, UiSelect, UiTextInput } from '@bms/ui';
import type { SourceReference } from '@/app/finance';

/** Edits the legal sources behind a tax or NSSF rule version (title, number, link, primary or secondary). */
const model = defineModel<SourceReference[]>({ required: true });
const add = () => model.value.push({ title: '', reference: null, issuedOn: null, kind: 'primary', language: null, url: null });
const remove = (i: number) => model.value.splice(i, 1);
/** Optional text fields are stored as null when empty. */
const set = (s: SourceReference, key: 'reference' | 'url', v: string | null | undefined) => (s[key] = v || null);
</script>
<template>
  <fieldset class="sources">
    <legend>Sources</legend>
    <div v-for="(s, i) in model" :key="i" class="source">
      <UiFormField label="Title" required><template #default="{ id }"><UiTextInput :id="id" v-model="s.title" placeholder="Prakas on …" /></template></UiFormField>
      <div class="form-grid">
        <UiFormField label="Number"><template #default="{ id }"><UiTextInput :id="id" :model-value="s.reference ?? ''" placeholder="No. 234/26" @update:model-value="set(s, 'reference', $event)" /></template></UiFormField>
        <UiFormField label="Kind"><template #default="{ id }"><UiSelect :id="id" v-model="s.kind" :options="[{ value: 'primary', label: 'Primary (official text)' }, { value: 'secondary', label: 'Secondary (summary)' }]" /></template></UiFormField>
      </div>
      <div class="row">
        <UiFormField label="Link" class="grow"><template #default="{ id }"><UiTextInput :id="id" :model-value="s.url ?? ''" type="url" placeholder="Link to the official text" @update:model-value="set(s, 'url', $event)" /></template></UiFormField>
        <UiButton variant="ghost" size="sm" :icon="Trash2" :aria-label="`Remove source ${i + 1}`" @click="remove(i)" />
      </div>
    </div>
    <UiButton v-if="model.length < 10" size="sm" variant="ghost" :icon="Plus" @click="add">Add source</UiButton>
  </fieldset>
</template>
<style scoped>
.sources { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: var(--space-3); }
legend { font-size: var(--text-sm); font-weight: var(--weight-medium); margin-bottom: var(--space-2); }
.source { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-3); border: 1px solid var(--border); border-radius: var(--radius-md); }
.row { display: flex; align-items: flex-end; gap: var(--space-2); }
.grow { flex: 1; }
</style>
