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
      <template #brand>
        <span class="brand"><span class="brand__mark"><Shield /></span><span><strong>Platform admin</strong><br /><span class="subtle">{{ session.user?.email }}</span></span></span>
      </template>
    </UiSidebar>
    <div class="main">
      <UiTopNavigation @menu="mobileOpen = true">
        <template #end><button type="button" class="ui-btn ui-btn--ghost" @click="router.push('/')"><ArrowLeft /> Back to business</button></template>
      </UiTopNavigation>
      <main><RouterView /></main>
    </div>
  </div>
</template>
<style scoped>
.main { margin-left: var(--sidebar-w); min-height: 100vh; }
@media (max-width: 1024px) { .main { margin-left: 0; } }
.brand { display: flex; gap: var(--space-3); align-items: center; font-size: var(--text-sm); line-height: 1.3; }
.brand__mark { width: 34px; height: 34px; border-radius: 10px; display: grid; place-items: center; background: var(--neutral-900); color: #fff; }
:global([data-theme='dark']) .brand__mark { background: var(--neutral-700); }
.brand__mark svg { width: 18px; height: 18px; }
</style>
