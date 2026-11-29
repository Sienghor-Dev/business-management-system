<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { KeyRound } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiTextInput, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';

const route = useRoute();
const router = useRouter();
const toast = useToast();
const token = route.query.token as string | undefined;
const linkError = route.query.error === 'INVALID_TOKEN' || !token;
const password = ref('');
const confirm = ref('');
const error = ref<string | null>(null);
const loading = ref(false);
async function submit() {
  if (password.value !== confirm.value) return void (error.value = 'The passwords do not match.');
  loading.value = true;
  error.value = null;
  try {
    await api.post('/auth/reset-password', { newPassword: password.value, token });
    toast.success('Password saved', 'Sign in with your new password.');
    router.replace('/login');
  } catch (e) {
    error.value = /token/i.test(errorMessage(e)) ? 'This link has expired or was already used. Request a new one.' : errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <div v-if="linkError" class="ui-stack">
    <h1 class="title">Link expired</h1>
    <UiAlert tone="warning">This password link is invalid, expired or already used.</UiAlert>
    <RouterLink to="/forgot-password" class="ui-btn ui-btn--primary">Request a new link</RouterLink>
  </div>
  <form v-else class="ui-stack" @submit.prevent="submit">
    <div><span class="icon"><KeyRound /></span><h1 class="title">Choose a password</h1><p class="muted">At least 10 characters. You'll be signed out on other devices.</p></div>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    <UiFormField label="New password" required><template #default="{ id }"><UiTextInput :id="id" v-model="password" type="password" autocomplete="new-password" autofocus /></template></UiFormField>
    <UiFormField label="Confirm password" required><template #default="{ id }"><UiTextInput :id="id" v-model="confirm" type="password" autocomplete="new-password" /></template></UiFormField>
    <UiButton type="submit" variant="primary" size="lg" block :loading="loading" :disabled="password.length < 10">Save password</UiButton>
  </form>
</template>
<style scoped>
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; margin: var(--space-3) 0 4px; }
.icon { width: 44px; height: 44px; border-radius: 12px; display: grid; place-items: center; background: var(--primary-soft); color: var(--primary-text); }
.icon svg { width: 22px; height: 22px; }
</style>
