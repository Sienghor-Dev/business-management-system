<script setup lang="ts">
import { ref, watch } from 'vue';
import { UiButton, UiFormField, UiModal, UiTextInput, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { usePrinters } from './printers';

/** Opening the cash drawer without a sale: the reason is recorded first, then the drawer opens. */
const open = defineModel<boolean>('open', { default: false });
const printers = usePrinters();
const toast = useToast();
const reason = ref('');
const busy = ref(false);
watch(open, (v) => v && (reason.value = ''));

async function confirm() {
  if (!reason.value.trim() || busy.value) return;
  busy.value = true;
  try {
    await api.post('/cash-drawer/open', { reason: reason.value.trim() });
    if (await printers.openDrawer()) toast.success('Drawer opened');
    open.value = false;
  } catch (e) {
    toast.error('Drawer not opened', errorMessage(e));
  } finally {
    busy.value = false;
  }
}
const quick = ['Change for a customer', 'Cash count', 'Paid out'];
</script>
<template>
  <UiModal v-model:open="open" title="Open the cash drawer" description="Opening it without a sale is recorded with your name and the reason." size="sm">
    <form class="ui-stack" @submit.prevent="confirm">
      <UiFormField label="Reason" required>
        <template #default="{ id }"><UiTextInput :id="id" v-model="reason" maxlength="200" autofocus placeholder="e.g. Change for a customer" /></template>
      </UiFormField>
      <div class="quick">
        <button v-for="q in quick" :key="q" type="button" class="quick__chip" @click="reason = q">{{ q }}</button>
      </div>
    </form>
    <template #footer>
      <UiButton @click="open = false">Cancel</UiButton>
      <UiButton variant="primary" :loading="busy" :disabled="!reason.trim()" @click="confirm">Open drawer</UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.quick { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.quick__chip { height: 30px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 99px; background: var(--surface); color: var(--text); font: inherit; font-size: var(--text-sm); cursor: pointer; }
.quick__chip:hover { border-color: var(--primary); }
</style>
