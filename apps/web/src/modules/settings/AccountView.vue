<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check } from 'lucide-vue-next';
import { UiAlert, UiAvatar, UiButton, UiCard, UiFormField, UiPageHeader, UiTextInput, UiThemeSwitcher, useToast } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useApiQuery } from '@/app/query';
import { useSession } from '@/app/session';
import { colorMode } from '@/app/theme';

const session = useSession();
const toast = useToast();
const current = ref('');
const next = ref('');
const error = ref<string | null>(null);
const busy = ref(false);
// People who sign in with Google may have no password yet; they set one without a current password.
const me = useApiQuery(['me', 'sign-in'], () => api.get<{ data: { signIn: { password: boolean; google: boolean } } }>('/me').then((r) => r.data.signIn));
const hasPassword = computed(() => me.data.value?.password !== false);
async function change() {
  busy.value = true;
  error.value = null;
  try {
    if (hasPassword.value) {
      await api.post('/me/password', { currentPassword: current.value, newPassword: next.value });
      toast.success('Password updated', 'Your other sessions were signed out.');
    } else {
      await api.post('/me/password/new', { newPassword: next.value });
      toast.success('Password set', 'You can now sign in with your email and password too.');
      await me.refetch();
    }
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
      <UiCard title="Password" :description="hasPassword ? 'Changing your password signs you out everywhere else.' : 'You sign in with Google. Set a password to sign in with your email as well.'">
        <form class="ui-stack narrow" @submit.prevent="change">
          <p v-if="me.data.value?.google" class="google muted"><Check /> Google sign-in is connected</p>
          <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
          <UiFormField v-if="hasPassword" label="Current password"><template #default="{ id }"><UiTextInput :id="id" v-model="current" type="password" autocomplete="current-password" /></template></UiFormField>
          <UiFormField label="New password" hint="At least 10 characters"><template #default="{ id }"><UiTextInput :id="id" v-model="next" type="password" autocomplete="new-password" /></template></UiFormField>
          <div><UiButton type="submit" variant="primary" :loading="busy" :disabled="(hasPassword && !current) || next.length < 10">{{ hasPassword ? 'Update password' : 'Set password' }}</UiButton></div>
        </form>
      </UiCard>
    </div>
  </div>
</template>
<style scoped>
.me { display: flex; align-items: center; gap: var(--space-4); }
.narrow { max-width: 420px; }
.google { display: flex; align-items: center; gap: var(--space-2); margin: 0; font-size: var(--text-sm); }
.google svg { width: 16px; height: 16px; color: var(--success); }
</style>
