<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { Building2, Lock, Mail, User, CheckCircle2 } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiTextInput } from '@bms/ui';
import { registerSchema } from '@bms/contracts';
import { api, ApiError, errorMessage, firstPerField } from '@/app/api';
import { useSession } from '@/app/session';
import GoogleButton from './GoogleButton.vue';
import { signInOptions, type SignInOptions } from './google';

const router = useRouter();
const session = useSession();
const form = reactive({ name: '', email: '', password: '', businessName: '' });
const errors = ref<Record<string, string>>({});
const error = ref<string | null>(null);
const loading = ref(false);
const options = ref<SignInOptions | null>(null);
onMounted(async () => (options.value = await signInOptions()));

async function submit() {
  error.value = null;
  // Same Zod contract as the API: validation is never duplicated by hand.
  const parsed = registerSchema.safeParse(form);
  if (!parsed.success) {
    errors.value = firstPerField(parsed.error.issues.map((i) => [String(i.path[0]), i.message]));
    return;
  }
  errors.value = {};
  loading.value = true;
  try {
    const res = await api.post<{ data: { organization: { id: string } } }>('/registration', parsed.data);
    await session.loadUser();
    await session.selectOrganization(res.data.organization.id);
    router.replace('/onboarding');
  } catch (e) {
    if (e instanceof ApiError) errors.value = e.fieldErrors;
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <form class="ui-stack" novalidate @submit.prevent="submit">
    <div>
      <h1 class="title">Start for free</h1>
      <p class="muted">Stock management and point of sale are free forever.</p>
    </div>
    <ul class="perks">
      <li><CheckCircle2 /> Products, inventory and stock counts</li>
      <li><CheckCircle2 /> Point of sale with receipts and refunds</li>
      <li><CheckCircle2 /> Upgrade to accounting without migrating</li>
    </ul>
    <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
    <template v-if="options?.google">
      <GoogleButton label="Sign up with Google" @error="(m) => (error = m)" />
      <p class="or" aria-hidden="true"><span>or with your email</span></p>
    </template>
    <UiFormField label="Business name" :error="errors.businessName" required>
      <template #default="{ id, invalid }"><UiTextInput :id="id" v-model="form.businessName" :icon="Building2" :invalid="invalid" autofocus /></template>
    </UiFormField>
    <UiFormField label="Your name" :error="errors.name" required>
      <template #default="{ id, invalid }"><UiTextInput :id="id" v-model="form.name" :icon="User" :invalid="invalid" autocomplete="name" /></template>
    </UiFormField>
    <UiFormField label="Email" :error="errors.email" required>
      <template #default="{ id, invalid }"><UiTextInput :id="id" v-model="form.email" :icon="Mail" type="email" :invalid="invalid" autocomplete="email" /></template>
    </UiFormField>
    <UiFormField label="Password" :error="errors.password" hint="At least 10 characters." required>
      <template #default="{ id, invalid }"><UiTextInput :id="id" v-model="form.password" :icon="Lock" type="password" :invalid="invalid" autocomplete="new-password" /></template>
    </UiFormField>
    <UiButton type="submit" variant="primary" size="lg" block :loading="loading">Create business</UiButton>
    <p class="muted center">Already have an account? <RouterLink to="/login">Sign in</RouterLink></p>
  </form>
</template>
<style scoped>
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; margin-bottom: 4px; }
.center { text-align: center; }
.or { display: flex; align-items: center; gap: var(--space-3); margin: 0; color: var(--text-muted); font-size: var(--text-sm); }
.or::before, .or::after { content: ''; flex: 1; border-top: 1px solid var(--border); }
.perks { list-style: none; margin: 0; padding: var(--space-3) var(--space-4); display: grid; gap: 6px; border-radius: var(--radius-lg); background: var(--surface-sunken); border: 1px solid var(--border); font-size: var(--text-sm); }
.perks li { display: flex; gap: var(--space-2); align-items: center; }
.perks svg { width: 16px; height: 16px; color: var(--success); }
</style>
