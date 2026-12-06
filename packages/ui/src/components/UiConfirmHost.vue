<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { confirmState } from '../composables/confirm';
import UiModal from './UiModal.vue';
import UiButton from './UiButton.vue';
import UiFormField from './UiFormField.vue';
import UiTextarea from './UiTextarea.vue';

const reason = ref('');
const open = computed({
  get: () => !!confirmState.current,
  set: (v) => {
    if (!v) settle(false);
  },
});
watch(() => confirmState.current, () => (reason.value = ''));
function settle(confirmed: boolean) {
  const c = confirmState.current;
  if (!c) return;
  if (confirmed && c.requireReason && !reason.value.trim()) return;
  confirmState.current = null;
  c.resolve({ confirmed, reason: reason.value.trim() });
}
</script>
<template>
  <!-- Confirmations often come from inside a drawer or dialog: always show them on top. -->
  <UiModal v-model:open="open" elevated :title="confirmState.current?.title ?? ''" size="sm">
    <p v-if="confirmState.current?.message" class="muted">{{ confirmState.current.message }}</p>
    <UiFormField v-if="confirmState.current?.requireReason" :label="confirmState.current.reasonLabel ?? 'Reason'" required class="reason">
      <template #default="{ id }"><UiTextarea :id="id" v-model="reason" :rows="2" autofocus /></template>
    </UiFormField>
    <template #footer>
      <UiButton @click="settle(false)">{{ confirmState.current?.cancelLabel ?? 'Cancel' }}</UiButton>
      <UiButton :variant="confirmState.current?.tone === 'danger' ? 'danger' : 'primary'" :disabled="confirmState.current?.requireReason && !reason.trim()" @click="settle(true)">
        {{ confirmState.current?.confirmLabel ?? 'Confirm' }}
      </UiButton>
    </template>
  </UiModal>
</template>
<style scoped>
.reason { margin-top: var(--space-4); }
</style>
