<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { KeyRound, Mail, MailCheck } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiTextInput } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import GoogleButton from './GoogleButton.vue';
import { signInOptions, type SignInOptions } from './google';

const options = ref<SignInOptions | null>(null);
onMounted(async () => (options.value = await signInOptions()));

const email = ref('');
const sent = ref(false);
const error = ref<string | null>(null);
const loading = ref(false);
async function submit() {
  loading.value = true;
  error.value = null;
  try {
    await api.post('/auth/request-password-reset', { email: email.value.trim().toLowerCase(), redirectTo: `${window.location.origin}/reset-password` });
    sent.value = true;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <div v-if="!options" />
  <!-- Reset links cannot be emailed yet: say so, and offer the ways that work. -->
  <div v-else-if="!options.passwordResetEmail" class="ui-stack">
    <div><h1 class="title">Forgot your password?</h1><p class="muted">Here is how to get back in.</p></div>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    <template v-if="options.google">
      <div class="way">
        <strong>Sign in with Google</strong>
        <p class="muted">Use the Google account with the same email address. It opens your existing account and businesses. You can then choose a new password in My account.</p>
        <GoogleButton @error="(m) => (error = m)" />
      </div>
    </template>
    <div class="way">
      <strong><KeyRound class="i" /> Staff: ask your business owner</strong>
      <p class="muted">An owner or manager can give you a new temporary password in Settings → Users → Reset password.</p>
    </div>
    <p class="muted center"><RouterLink to="/login">Back to sign in</RouterLink></p>
  </div>
  <div v-else-if="sent" class="ui-stack center">
    <span class="icon"><MailCheck /></span>
    <h1 class="title">Check your email</h1>
    <p class="muted">If an account exists for {{ email }}, we've sent a link to choose a new password. It expires in 1 hour.</p>
    <RouterLink to="/login">Back to sign in</RouterLink>
  </div>
  <form v-else class="ui-stack" @submit.prevent="submit">
    <div><h1 class="title">Forgot your password?</h1><p class="muted">Enter your email and we'll send you a reset link.</p></div>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    <UiFormField label="Email" required><template #default="{ id }"><UiTextInput :id="id" v-model="email" :icon="Mail" type="email" autocomplete="email" autofocus /></template></UiFormField>
    <UiButton type="submit" variant="primary" size="lg" block :loading="loading" :disabled="!email">Send reset link</UiButton>
    <p class="muted center"><RouterLink to="/login">Back to sign in</RouterLink></p>
  </form>
</template>
<style scoped>
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; margin-bottom: 4px; }
.center { text-align: center; align-items: center; }
.icon { width: 52px; height: 52px; border-radius: 99px; display: grid; place-items: center; background: var(--success-soft); color: var(--success); }
.way { display: flex; flex-direction: column; gap: var(--space-2); padding: var(--space-4); border: 1px solid var(--border); border-radius: var(--radius-md); }
.way p { margin: 0; font-size: var(--text-sm); }
.i { display: inline; width: 15px; height: 15px; vertical-align: -2px; }
.icon svg { width: 24px; height: 24px; }
</style>
