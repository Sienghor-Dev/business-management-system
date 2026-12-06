<script setup lang="ts">
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { Bell, Building2, Check, ChevronsUpDown, LogOut, Monitor, Moon, Shield, Sun, User } from 'lucide-vue-next';
import { useQueryClient } from '@tanstack/vue-query';
import { UiAvatar, UiDropdown, UiSidebar, UiTopNavigation, formatRelative } from '@bms/ui';
import { useSession } from '@/app/session';
import { buildNavigation } from '@/app/navigation';
import { colorMode } from '@/app/theme';
import { api } from '@/app/api';
import { useApiMutation, useApiQuery } from '@/app/query';

const session = useSession();
const route = useRoute();
const router = useRouter();
const qc = useQueryClient();
const collapsed = ref(localStorage.getItem('bms.sidebar') === 'collapsed');
const mobileOpen = ref(false);
const sections = computed(() => buildNavigation((p) => session.can(p), (f) => session.feature(f)));
const setCollapsed = (v: boolean) => {
  collapsed.value = v;
  localStorage.setItem('bms.sidebar', v ? 'collapsed' : 'expanded');
};

interface Notification { id: string; title: string; body: string | null; readAt: string | null; createdAt: string; type: string; data: { productId?: string } | null }
const notifications = useApiQuery(['notifications'], () => api.get<{ data: Notification[]; meta: { unread: number } }>('/notifications'), { refetchInterval: 60_000 });
const markAll = useApiMutation(() => api.post('/notifications/read-all'), { invalidate: [['notifications']] });
const openNotification = async (n: Notification) => {
  // Marking as read must never stop the user from opening what the notification points to.
  if (!n.readAt) await api.post(`/notifications/${n.id}/read`).catch(() => undefined);
  qc.invalidateQueries({ queryKey: [session.organizationId, 'notifications'] });
  if (n.data?.productId) router.push(`/products/${n.data.productId}`);
};

async function switchBusiness(id: string) {
  if (id === session.organizationId) return;
  qc.clear();
  await session.selectOrganization(id);
  router.push('/');
}
async function signOut() {
  await session.signOut();
  qc.clear();
  router.push('/login');
}
async function setMode(mode: 'light' | 'dark' | 'system') {
  colorMode.value = mode;
  await api.patch('/me/preferences', { colorMode: mode }).catch(() => undefined);
}
const modeIcon = computed(() => (colorMode.value === 'dark' ? Moon : colorMode.value === 'light' ? Sun : Monitor));
const trial = computed(() => session.context?.entitlements.subscriptions.find((s) => s.status === 'trial' && s.trialEndsAt));
const trialDays = computed(() => (trial.value?.trialEndsAt ? Math.max(0, Math.ceil((Date.parse(trial.value.trialEndsAt) - Date.now()) / 86400000)) : 0));
</script>

<template>
  <div class="shell" :class="{ collapsed }">
    <UiSidebar :sections="sections" :active-path="route.path" :collapsed="collapsed" :mobile-open="mobileOpen" @update:collapsed="setCollapsed" @update:mobile-open="mobileOpen = $event">
      <template #brand="{ collapsed: c }">
        <RouterLink to="/" class="brand">
          <span class="brand__mark" aria-hidden="true">{{ session.organization?.name?.[0]?.toUpperCase() ?? 'B' }}</span>
          <span v-if="!c" class="brand__text">
            <span class="brand__name">{{ session.organization?.name }}</span>
            <span class="brand__plan">{{ session.context?.entitlements.subscriptions.filter((s) => !['expired', 'cancelled'].includes(s.status)).map((s) => s.planName.split(' — ')[0]).join(' + ') }}</span>
          </span>
        </RouterLink>
      </template>
      <template #footer="{ collapsed: c }">
        <RouterLink v-if="!c && session.can('subscription.view') && session.feature('finance.ledger') === 'none'" to="/settings/subscription" class="upsell">
          <strong>Unlock Finance</strong><span>Accounting, tax & payroll</span>
        </RouterLink>
      </template>
    </UiSidebar>

    <div class="shell__main">
      <UiTopNavigation @menu="mobileOpen = true">
        <template #start>
          <UiDropdown v-if="session.memberships.length > 1" align="left" width="280px">
            <template #trigger="{ toggle }">
              <button type="button" class="ui-btn ui-btn--ghost switcher" @click="toggle"><Building2 /> {{ session.organization?.name }} <ChevronsUpDown /></button>
            </template>
            <template #default>
              <p class="dd-label">Switch business</p>
              <button v-for="m in session.memberships.filter((x) => x.status === 'active')" :key="m.organizationId" type="button" role="menuitem" class="dd__item" @click="switchBusiness(m.organizationId)">
                <Building2 /> <span class="spacer">{{ m.name }}</span> <Check v-if="m.organizationId === session.organizationId" />
              </button>
            </template>
          </UiDropdown>
          <span v-if="trial" class="trial-pill">{{ trial.planName }} trial · {{ trialDays }} day{{ trialDays === 1 ? '' : 's' }} left</span>
        </template>
        <template #end>
          <UiDropdown width="340px">
            <template #trigger="{ toggle }">
              <button type="button" class="ui-btn ui-btn--ghost ui-btn--icon bell" aria-label="Notifications" @click="toggle">
                <Bell /><span v-if="notifications.data.value?.meta.unread" class="bell__dot">{{ notifications.data.value.meta.unread }}</span>
              </button>
            </template>
            <template #default>
              <div class="notif-head"><strong>Notifications</strong><button v-if="notifications.data.value?.meta.unread" type="button" class="ui-link-button" @click="markAll.mutate(undefined)">Mark all read</button></div>
              <p v-if="!notifications.data.value?.data.length" class="notif-empty">You're all caught up.</p>
              <button v-for="n in notifications.data.value?.data.slice(0, 8)" :key="n.id" type="button" role="menuitem" class="dd__item notif" :class="{ unread: !n.readAt }" @click="openNotification(n)">
                <span class="notif__title">{{ n.title }}</span>
                <span class="notif__body">{{ n.body }} · {{ formatRelative(n.createdAt) }}</span>
              </button>
            </template>
          </UiDropdown>
          <UiDropdown
            :items="[
              { label: 'Light', icon: Sun, onSelect: () => setMode('light') },
              { label: 'Dark', icon: Moon, onSelect: () => setMode('dark') },
              { label: 'System', icon: Monitor, onSelect: () => setMode('system') },
            ]"
            width="160px"
          >
            <template #trigger="{ toggle }"><button type="button" class="ui-btn ui-btn--ghost ui-btn--icon" aria-label="Color mode" @click="toggle"><component :is="modeIcon" /></button></template>
          </UiDropdown>
          <UiDropdown width="240px">
            <template #trigger="{ toggle }">
              <button type="button" class="user-btn" aria-label="Account menu" @click="toggle"><UiAvatar :name="session.user?.name ?? '?'" :size="32" /></button>
            </template>
            <template #default="{ close }">
              <div class="user-head"><strong>{{ session.user?.name }}</strong><span>{{ session.user?.email }}</span></div>
              <RouterLink to="/account" class="dd__item" role="menuitem" @click="close()"><User /> My account</RouterLink>
              <RouterLink v-if="session.platformRole" to="/platform" class="dd__item" role="menuitem" @click="close()"><Shield /> Platform admin</RouterLink>
              <button type="button" class="dd__item" role="menuitem" @click="signOut"><LogOut /> Sign out</button>
            </template>
          </UiDropdown>
        </template>
      </UiTopNavigation>
      <main id="main" class="shell__content">
        <RouterView v-slot="{ Component, route: r }">
          <Transition name="page" mode="out-in">
            <component :is="Component" :key="r.path" />
          </Transition>
        </RouterView>
      </main>
    </div>
  </div>
</template>

<style scoped>
.shell__main { margin-left: var(--sidebar-w); min-height: 100vh; transition: margin-left var(--duration-slow) var(--ease-out); }
.collapsed .shell__main { margin-left: var(--sidebar-w-collapsed); }
@media (max-width: 1024px) { .shell__main, .collapsed .shell__main { margin-left: 0; } }
.brand { display: flex; align-items: center; gap: var(--space-3); color: var(--text); text-decoration: none !important; min-width: 0; }
.brand__mark { width: 34px; height: 34px; flex-shrink: 0; border-radius: 10px; display: grid; place-items: center; font-weight: var(--weight-bold); color: var(--on-primary); background: linear-gradient(135deg, var(--primary), var(--accent)); box-shadow: 0 6px 16px -6px var(--primary); }
.brand__text { display: flex; flex-direction: column; min-width: 0; }
.brand__name { font-weight: var(--weight-semibold); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.brand__plan { font-size: var(--text-xs); color: var(--text-subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.upsell { flex: 1; display: flex; flex-direction: column; padding: var(--space-3); border-radius: var(--radius-md); background: linear-gradient(135deg, var(--primary-soft), var(--accent-soft)); border: 1px solid var(--primary-soft-border); color: var(--text); text-decoration: none !important; font-size: var(--text-sm); }
.upsell span { color: var(--text-muted); font-size: var(--text-xs); }
.switcher svg { width: 15px; height: 15px; }
.dd-label { padding: 6px 10px; font-size: var(--text-xs); color: var(--text-subtle); text-transform: uppercase; letter-spacing: 0.05em; }
.trial-pill { overflow: hidden; text-overflow: ellipsis; min-width: 0; font-size: var(--text-xs); padding: 4px 10px; border-radius: 99px; background: var(--info-soft); color: var(--info-text); font-weight: var(--weight-medium); white-space: nowrap; }
.bell { position: relative; }
.bell__dot { position: absolute; top: 4px; right: 4px; min-width: 16px; height: 16px; padding: 0 4px; border-radius: 99px; background: var(--danger); color: #fff; font-size: 10px; display: grid; place-items: center; }
.notif-head { display: flex; justify-content: space-between; align-items: center; padding: 6px 10px 8px; }
.notif-empty { padding: var(--space-4) 10px; color: var(--text-muted); }
.notif { flex-direction: column; align-items: flex-start !important; gap: 2px !important; }
.notif.unread { background: var(--primary-soft); }
.notif__title { font-weight: var(--weight-medium); }
.notif__body { font-size: var(--text-xs); color: var(--text-muted); }
.user-btn { border: 0; background: none; padding: 2px; border-radius: 99px; cursor: pointer; }
.user-head { display: flex; flex-direction: column; padding: 8px 10px 10px; border-bottom: 1px solid var(--border); margin-bottom: 6px; }
.user-head span { font-size: var(--text-xs); color: var(--text-muted); }
.page-enter-active, .page-leave-active { transition: opacity 160ms ease, transform 200ms var(--ease-out); }
.page-enter-from { opacity: 0; transform: translateY(6px); }
.page-leave-to { opacity: 0; }
@media (max-width: 640px) { .trial-pill { display: none; } }
</style>
