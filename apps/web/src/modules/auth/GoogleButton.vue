<script setup lang="ts">
import { ref } from 'vue';
import { UiButton } from '@bms/ui';
import { errorMessage } from '@/app/api';
import { continueWithGoogle } from './google';
import GoogleLogo from './GoogleLogo.vue';

const props = withDefaults(defineProps<{ redirect?: string; label?: string }>(), { redirect: '/', label: 'Continue with Google' });
const emit = defineEmits<{ error: [message: string] }>();
const loading = ref(false);
async function go() {
  loading.value = true;
  try {
    await continueWithGoogle(props.redirect);
  } catch (e) {
    emit('error', errorMessage(e));
    loading.value = false;
  }
}
</script>
<template>
  <UiButton type="button" size="lg" block :loading="loading" :icon="GoogleLogo" @click="go">{{ label }}</UiButton>
</template>
