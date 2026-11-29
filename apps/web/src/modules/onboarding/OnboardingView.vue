<script setup lang="ts">
import { reactive, ref } from 'vue';
import { useRouter } from 'vue-router';
import { AnimatePresence, motion } from 'motion-v';
import { ArrowLeft, ArrowRight, Check } from 'lucide-vue-next';
import { UiAlert, UiButton, UiFormField, UiSelect, UiTextInput, UiTextarea } from '@bms/ui';
import { api, errorMessage } from '@/app/api';
import { useSession } from '@/app/session';

const router = useRouter();
const session = useSession();
const step = ref(0);
const form = reactive({
  legalName: session.organization?.legalName ?? session.organization?.name ?? '',
  taxId: '',
  phone: '',
  address: '',
  industry: 'retail',
  baseCurrency: 'KHR',
  timezone: 'Asia/Phnom_Penh',
  locationName: 'Main Store',
});
const error = ref<string | null>(null);
const loading = ref(false);
const steps = ['Business', 'Location & currency', 'Ready'];

async function finish() {
  loading.value = true;
  error.value = null;
  try {
    await api.post('/organization/onboarding', form);
    await session.loadContext();
    step.value = 2;
  } catch (e) {
    error.value = errorMessage(e);
  } finally {
    loading.value = false;
  }
}
</script>
<template>
  <div class="onb">
    <ol class="steps">
      <li v-for="(s, i) in steps" :key="s" :class="{ done: i < step, current: i === step }"><span class="dot"><Check v-if="i < step" /><template v-else>{{ i + 1 }}</template></span>{{ s }}</li>
    </ol>
    <AnimatePresence mode="wait">
      <motion.div :key="step" :initial="{ opacity: 0, x: 16 }" :animate="{ opacity: 1, x: 0 }" :exit="{ opacity: 0, x: -16 }" :transition="{ duration: 0.2 }" class="ui-stack">
        <template v-if="step === 0">
          <div><h1 class="title">Tell us about {{ session.organization?.name }}</h1><p class="muted">This appears on receipts and documents. You can change it later.</p></div>
          <UiFormField label="Legal name"><template #default="{ id }"><UiTextInput :id="id" v-model="form.legalName" /></template></UiFormField>
          <div class="form-grid">
            <UiFormField label="Tax ID (VATTIN)" hint="Optional"><template #default="{ id }"><UiTextInput :id="id" v-model="form.taxId" placeholder="K001-…" /></template></UiFormField>
            <UiFormField label="Phone"><template #default="{ id }"><UiTextInput :id="id" v-model="form.phone" type="tel" /></template></UiFormField>
          </div>
          <UiFormField label="Address"><template #default="{ id }"><UiTextarea :id="id" v-model="form.address" :rows="2" /></template></UiFormField>
          <UiFormField label="Industry">
            <template #default="{ id }"><UiSelect :id="id" v-model="form.industry" :options="[{ value: 'retail', label: 'Retail shop' }, { value: 'grocery', label: 'Grocery / mini-mart' }, { value: 'pharmacy', label: 'Pharmacy' }, { value: 'food', label: 'Café / restaurant' }, { value: 'wholesale', label: 'Wholesale / distribution' }, { value: 'services', label: 'Services' }, { value: 'other', label: 'Other' }]" /></template>
          </UiFormField>
          <div class="actions"><UiButton variant="primary" :icon-right="ArrowRight" @click="step = 1">Continue</UiButton></div>
        </template>
        <template v-else-if="step === 1">
          <div><h1 class="title">Location & currency</h1><p class="muted">The accounting currency cannot be changed once you start trading.</p></div>
          <UiAlert v-if="error" tone="danger">{{ error }}</UiAlert>
          <UiFormField label="First store or warehouse"><template #default="{ id }"><UiTextInput :id="id" v-model="form.locationName" /></template></UiFormField>
          <div class="form-grid">
            <UiFormField label="Base currency" hint="KHR is the default accounting currency in Cambodia.">
              <template #default="{ id }"><UiSelect :id="id" v-model="form.baseCurrency" :options="[{ value: 'KHR', label: 'KHR — Cambodian Riel' }, { value: 'USD', label: 'USD — US Dollar' }]" /></template>
            </UiFormField>
            <UiFormField label="Time zone">
              <template #default="{ id }"><UiSelect :id="id" v-model="form.timezone" :options="[{ value: 'Asia/Phnom_Penh', label: 'Phnom Penh (UTC+7)' }, { value: 'Asia/Bangkok', label: 'Bangkok (UTC+7)' }, { value: 'Asia/Ho_Chi_Minh', label: 'Ho Chi Minh (UTC+7)' }, { value: 'Asia/Singapore', label: 'Singapore (UTC+8)' }]" /></template>
            </UiFormField>
          </div>
          <div class="actions"><UiButton :icon="ArrowLeft" variant="ghost" @click="step = 0">Back</UiButton><UiButton variant="primary" :loading="loading" @click="finish">Finish setup</UiButton></div>
        </template>
        <template v-else>
          <div class="done">
            <span class="done__icon"><Check /></span>
            <h1 class="title">You're all set</h1>
            <p class="muted">Add your first products, receive stock, then start selling.</p>
          </div>
          <div class="actions center">
            <UiButton @click="router.replace('/products')">Add products</UiButton>
            <UiButton variant="primary" @click="router.replace('/')">Go to dashboard</UiButton>
          </div>
        </template>
      </motion.div>
    </AnimatePresence>
  </div>
</template>
<style scoped>
.onb { max-width: 520px !important; }
.title { font-size: var(--text-2xl); letter-spacing: -0.03em; margin-bottom: 4px; }
.steps { display: flex; gap: var(--space-4); list-style: none; padding: 0; margin: 0 0 var(--space-8); font-size: var(--text-sm); color: var(--text-subtle); }
.steps li { display: flex; align-items: center; gap: var(--space-2); }
.steps .current { color: var(--text); font-weight: var(--weight-medium); }
.dot { width: 24px; height: 24px; border-radius: 99px; display: grid; place-items: center; font-size: 12px; border: 1px solid var(--border-strong); }
.current .dot { border-color: var(--primary); color: var(--primary-text); box-shadow: 0 0 0 3px var(--focus-ring); }
.done .dot { background: var(--primary); color: var(--on-primary); border-color: var(--primary); }
.dot svg { width: 13px; height: 13px; }
.actions { display: flex; justify-content: flex-end; gap: var(--space-2); }
.actions.center { justify-content: center; }
.done { text-align: center; display: flex; flex-direction: column; align-items: center; gap: var(--space-2); }
.done__icon { width: 64px; height: 64px; border-radius: 99px; display: grid; place-items: center; background: var(--success-soft); color: var(--success); margin-bottom: var(--space-2); }
.done__icon svg { width: 30px; height: 30px; }
</style>
