<script setup lang="ts">
import { ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { ArrowLeft, Shield } from 'lucide-vue-next';
import { UiSidebar, UiTopNavigation } from '@bms/ui';
import { PLATFORM_NAVIGATION } from '@/app/navigation';
import { useSession } from '@/app/session';
const route = useRoute();
const router = useRouter();
const session = useSession();
const mobileOpen = ref(false);
</script>
<template>
  <div>
    <UiSidebar :sections="PLATFORM_NAVIGATION" :active-path="route.path" :mobile-open="mobileOpen" @update:mobile-open="mobileOpen = $event">
      <template #brand="{ collapsed }">
        <span class="brand" :class="{ 'brand--rail': collapsed }"><span class="brand__mark"><Shield /></span><span><strong>Platform admin</strong><br /><span class="subtle">{{ session.user?.email }}</span></span></span>
      </template>
    </UiSidebar>
    <div class="main">
      <UiTopNavigation :title="(route.meta.title as string | undefined)" @menu="mobileOpen = true">
        <template #end><button type="button" class="ui-btn ui-btn--ghost" @click="router.push('/')"><ArrowLeft /> Back to business</button></template>
      </UiTopNavigation>
      <main><RouterView /></main>
    </div>
  </div>
</template>
<style scoped>
.main { margin-left: var(--sidebar-w); min-height: 100vh; min-height: 100dvh; padding-right: env(safe-area-inset-right); }
@media (max-width: 1024px) { .main { margin-left: var(--sidebar-w-collapsed); } }
@media (max-width: 720px) { .main { margin-left: 0; padding-left: env(safe-area-inset-left); } }
.brand { white-space: nowrap; }
.brand--rail > :not(.brand__mark) { display: none; }
.brand { display: flex; gap: var(--space-3); align-items: center; font-size: var(--text-sm); line-height: 1.3; }
.brand__mark { flex-shrink: 0; width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; background: var(--neutral-900); color: #fff; }
[data-theme='dark'] .brand__mark { background: var(--neutral-700); }
.brand__mark svg { width: 18px; height: 18px; }
</style>
