<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { KeyRound } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiTextInput } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useSession } from '@/app/session';

const router = useRouter();
const session = useSession();
const current = ref('');
const next = ref('');
const confirm = ref('');
const error = ref<string | null>(null);
const loading = ref(false);
async function submit() {
  if (next.value !== confirm.value) return void (error.value = 'The new passwords do not match.');
  loading.value = true;
  error.value = null;
  try {
    await api.post('/me/password', { currentPassword: current.value, newPassword: next.value });
    await session.loadContext();
    router.replace('/');
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <form class="ui-stack" @submit.prevent="submit">
    <div>
      <span class="icon"><KeyRound /></span>
      <h1 class="title">Choose a new password</h1>
      <p class="muted">{{ session.context?.member.mustChangePassword ? 'Your administrator gave you a temporary password. Set your own to continue.' : 'Other devices will be signed out.' }}</p>
    </div>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    <UiFormField label="Current (temporary) password" required>
      <template #default="{ id }"><UiTextInput :id="id" v-model="current" type="password" autocomplete="current-password" autofocus /></template>
    </UiFormField>
    <UiFormField label="New password" hint="At least 10 characters." required>
      <template #default="{ id }"><UiTextInput :id="id" v-model="next" type="password" autocomplete="new-password" /></template>
    </UiFormField>
    <UiFormField label="Confirm new password" required>
      <template #default="{ id }"><UiTextInput :id="id" v-model="confirm" type="password" autocomplete="new-password" /></template>
    </UiFormField>
    <UiButton type="submit" variant="primary" block :loading="loading" :disabled="next.length < 10">Update password</UiButton>
  </form>
</template>
<style scoped>
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; margin: var(--space-3) 0 4px; }
.icon { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; background: var(--primary-soft); color: var(--primary-text); }
.icon svg { width: 22px; height: 22px; }
</style>
