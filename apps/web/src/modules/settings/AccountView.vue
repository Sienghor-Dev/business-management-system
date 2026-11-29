<script setup lang="ts">
import { ref } from 'vue';
import { UiAlert, UiAvatar, UiButton, UiCard, UiFormField, UiPageHeader, UiTextInput, UiThemeSwitcher, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useSession } from '@/app/session';
import { colorMode } from '@/app/theme';

const session = useSession();
const toast = useToast();
const current = ref('');
const next = ref('');
const error = ref<string | null>(null);
const busy = ref(false);
async function change() {
  busy.value = true;
  error.value = null;
  try {
    await api.post('/me/password', { currentPassword: current.value, newPassword: next.value });
    toast.success('Password updated', 'Your other sessions were signed out.');
    current.value = next.value = '';
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    busy.value = false;
  }
}
</script>
<template>
  <div class="page page--narrow">
    <UiPageHeader title="My account" />
    <div class="ui-stack">
      <UiCard>
        <div class="me"><UiAvatar :name="session.user?.name ?? '?'" :size="56" /><div><h2>{{ session.user?.name }}</h2><p class="muted">{{ session.user?.email }}</p></div></div>
      </UiCard>
      <UiCard title="Appearance"><UiThemeSwitcher v-model="colorMode" @update:model-value="(m) => api.patch('/me/preferences', { colorMode: m })" /></UiCard>
      <UiCard title="Password" description="Changing your password signs you out everywhere else.">
        <form class="ui-stack narrow" @submit.prevent="change">
          <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
          <UiFormField label="Current password"><template #default="{ id }"><UiTextInput :id="id" v-model="current" type="password" autocomplete="current-password" /></template></UiFormField>
          <UiFormField label="New password" hint="At least 10 characters"><template #default="{ id }"><UiTextInput :id="id" v-model="next" type="password" autocomplete="new-password" /></template></UiFormField>
          <div><UiButton type="submit" variant="primary" :loading="busy" :disabled="!current || next.length < 10">Update password</UiButton></div>
        </form>
      </UiCard>
    </div>
  </div>
</template>
<style scoped>
.me { display: flex; align-items: center; gap: var(--space-4); }
.narrow { max-width: 420px; }
</style>
