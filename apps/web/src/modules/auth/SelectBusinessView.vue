<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { Building2, ChevronRight, Plus } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiTextInput, UiStatusBadge } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useSession } from '@/app/session';

const router = useRouter();
const session = useSession();
const creating = ref(session.memberships.length === 0);
const businessName = ref('');
const error = ref<string | null>(null);
const loading = ref(false);

async function choose(id: string) {
  await session.selectOrganization(id);
  router.replace('/');
}
async function create() {
  loading.value = true;
  error.value = null;
  try {
    const res = await api.post<{ data: { id: string } }>('/organizations', { businessName: businessName.value });
    await session.loadUser();
    await choose(res.data.id);
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <div class="ui-stack">
    <div>
      <h1 class="title">{{ creating ? 'Create your business' : 'Choose a business' }}</h1>
      <p class="muted">Signed in as {{ session.user?.email }}</p>
    </div>
    <template v-if="!creating">
      <button v-for="m in session.memberships" :key="m.organizationId" type="button" class="biz ui-card" :disabled="m.status !== 'active'" @click="choose(m.organizationId)">
        <span class="biz__icon"><Building2 /></span>
        <span class="biz__name">{{ m.name }}<span v-if="m.isOwner" class="subtle"> · Owner</span></span>
        <UiStatusBadge v-if="m.status !== 'active'" :status="m.status" />
        <ChevronRight v-else />
      </button>
      <UiButton variant="ghost" :icon="Plus" @click="creating = true">Create another business</UiButton>
    </template>
    <form v-else class="ui-stack" @submit.prevent="create">
      <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
      <UiFormField label="Business name" required>
        <template #default="{ id }"><UiTextInput :id="id" v-model="businessName" :icon="Building2" autofocus /></template>
      </UiFormField>
      <UiButton type="submit" variant="primary" block :loading="loading" :disabled="!businessName.trim()">Create business</UiButton>
      <UiButton v-if="session.memberships.length" variant="ghost" @click="creating = false">Back</UiButton>
    </form>
    <button type="button" class="ui-link-button" @click="session.signOut().then(() => router.push('/login'))">Sign out</button>
  </div>
</template>
<style scoped>
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; }
.biz { display: flex; align-items: center; gap: var(--space-3); padding: var(--space-3) var(--space-4); text-align: left; cursor: pointer; transition: border-color var(--duration-fast), transform var(--duration-fast); }
.biz:hover:not(:disabled) { border-color: var(--primary); transform: translateY(-1px); }
.biz__icon { width: 38px; height: 38px; border-radius: var(--radius-md); background: var(--primary-soft); color: var(--primary-text); display: grid; place-items: center; }
.biz__icon svg, .biz > svg { width: 18px; height: 18px; }
.biz__name { flex: 1; font-weight: var(--weight-medium); }
</style>
