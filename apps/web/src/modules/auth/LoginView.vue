<script setup lang="ts">
import { onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Lock, Mail } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiTextInput } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useSession } from '@/app/session';
import GoogleButton from './GoogleButton.vue';
import { googleErrorMessage, signInOptions, type SignInOptions } from './google';

const router = useRouter();
const route = useRoute();
const session = useSession();
const email = ref('');
const password = ref('');
const error = ref<string | null>(googleErrorMessage(route.query.error as string | undefined));
const loading = ref(false);
const options = ref<SignInOptions | null>(null);
onMounted(async () => (options.value = await signInOptions()));

async function submit() {
  error.value = null;
  loading.value = true;
  try {
    await api.post('/auth/sign-in/email', { email: email.value.trim().toLowerCase(), password: password.value });
    await session.loadUser();
    router.replace((route.query.redirect as string) || '/');
  } catch (e) {
    // Same message for an unknown account and a wrong password, so sign-in does not reveal who has an account.
    const code = (e as { code?: string }).code;
    error.value = code === 'INVALID_EMAIL_OR_PASSWORD' || /invalid/i.test(errorMessage(e)) ? 'Incorrect email or password.' : errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <form class="ui-stack" novalidate @submit.prevent="submit">
    <div>
      <h1 class="title">Welcome back</h1>
      <p class="muted">Sign in to manage your business.</p>
    </div>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    <template v-if="options?.google">
      <GoogleButton :redirect="(route.query.redirect as string) || '/'" @error="(m) => (error = m)" />
      <p class="or" aria-hidden="true"><span>or with your password</span></p>
    </template>
    <UiFormField label="Email" required>
      <template #default="{ id }"><UiTextInput :id="id" v-model="email" :icon="Mail" type="email" autocomplete="email" autofocus required /></template>
    </UiFormField>
    <UiFormField label="Password" required>
      <template #default="{ id }"><UiTextInput :id="id" v-model="password" :icon="Lock" type="password" autocomplete="current-password" required /></template>
    </UiFormField>
    <RouterLink to="/forgot-password" class="forgot">Forgot password?</RouterLink>
    <UiButton type="submit" variant="primary" size="lg" block :loading="loading" :disabled="!email || !password">Sign in</UiButton>
    <p class="muted center">New here? <RouterLink to="/register">Create a free business account</RouterLink></p>
    <p class="muted center small"><RouterLink to="/about">About</RouterLink> · <RouterLink to="/privacy">Privacy</RouterLink></p>
  </form>
</template>
<style scoped>
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; margin-bottom: 4px; }
.center { text-align: center; }
.small { font-size: var(--text-sm); }
.or { display: flex; align-items: center; gap: var(--space-3); margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
.or::before, .or::after { content: ''; flex: 1; border-top: 1px solid var(--border); }
.forgot { align-self: flex-end; font-size: var(--text-sm); margin-top: calc(-1 * var(--space-3)); }
</style>
