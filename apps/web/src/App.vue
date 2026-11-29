<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { MotionConfig } from 'motion-v';
import { UiConfirmHost, UiToastViewport } from '@bms/ui';
import { DEFAULT_THEME } from '@bms/design-tokens';
import AppLayout from './layouts/AppLayout.vue';
import AuthLayout from './layouts/AuthLayout.vue';
import PlatformLayout from './layouts/PlatformLayout.vue';
import { useSession } from './app/session';
import { colorMode, themeConfig } from './app/theme';

const route = useRoute();
// Render nothing until the first navigation (and its guards) resolves; otherwise the
// default layout would mount for the start route and fire authenticated requests.
const ready = ref(false);
useRouter().isReady().then(() => (ready.value = true));
const session = useSession();
const layout = computed(() => route.meta.layout ?? 'app');

// Business branding + the member's saved color mode follow the active business.
watch(
  () => session.context,
  (ctx) => {
    themeConfig.value = ctx?.theme ?? DEFAULT_THEME;
    const pref = ctx?.member.preferences?.colorMode;
    if (pref) colorMode.value = pref;
  },
  { immediate: true },
);
</script>

<template>
  <MotionConfig reduced-motion="user">
    <div v-if="!ready" class="boot" role="status" aria-label="Loading"><span class="boot__mark" /></div>
    <AuthLayout v-else-if="layout === 'auth'"><RouterView /></AuthLayout>
    <PlatformLayout v-else-if="layout === 'platform'" />
    <RouterView v-else-if="layout === 'bare'" />
    <AppLayout v-else />
    <UiToastViewport />
    <UiConfirmHost />
  </MotionConfig>
</template>

<style scoped>
.boot { position: fixed; inset: 0; display: grid; place-items: center; background: var(--bg); }
.boot__mark { width: 40px; height: 40px; border-radius: 12px; background: linear-gradient(135deg, var(--primary), var(--accent)); animation: pulse 1.2s ease-in-out infinite; }
@keyframes pulse { 0%, 100% { transform: scale(0.92); opacity: 0.7; } 50% { transform: scale(1); opacity: 1; } }
</style>
