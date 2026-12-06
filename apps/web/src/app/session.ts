import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { ThemeConfig } from '@bms/design-tokens';
import { api, setApiOrganization } from './api';
import { setMonitoringContext } from './monitoring';

export interface Membership {
  organizationId: string;
  name: string;
  status: string;
  isOwner: boolean;
  onboardingCompleted: boolean;
}
export interface TenantContextDto {
  organization: { id: string; name: string; legalName: string | null; baseCurrency: string; timezone: string; onboardingCompleted: boolean; taxId: string | null; address: string | null; phone: string | null };
  member: { id: string; isOwner: boolean; mustChangePassword: boolean; preferences: { colorMode?: 'light' | 'dark' | 'system'; density?: 'compact' | 'comfortable' } };
  permissions: 'all' | string[];
  entitlements: {
    features: Record<string, 'full' | 'read_only' | 'none'>;
    limits: Record<string, number | null>;
    subscriptions: { id: string; planCode: string; planName: string; status: string; currentPeriodEnd: string | null; trialEndsAt: string | null }[];
  };
  theme: ThemeConfig;
  settings: { allowNegativeStock: boolean; receiptHeader?: string | null; receiptFooter?: string | null };
  capabilities: { email: boolean; attachments: boolean };
}

const ORG_KEY = 'bms.organizationId';

export const useSession = defineStore('session', () => {
  const user = ref<{ id: string; name: string; email: string } | null>(null);
  const memberships = ref<Membership[]>([]);
  const platformRole = ref<string | null>(null);
  const context = ref<TenantContextDto | null>(null);
  const loaded = ref(false);
  const organizationId = ref<string | null>(localStorage.getItem(ORG_KEY));
  // Error monitoring sees opaque ids only (Phase 8, F-18). No-op when monitoring is not initialised.
  watch([() => user.value?.id ?? null, organizationId], ([userId, orgId]) => setMonitoringContext({ userId, organizationId: orgId }), { immediate: true });

  const isAuthenticated = computed(() => !!user.value);
  const organization = computed(() => context.value?.organization ?? null);
  const currency = computed(() => context.value?.organization.baseCurrency ?? 'KHR');
  const timezone = computed(() => context.value?.organization.timezone ?? 'Asia/Phnom_Penh');

  function can(permission: string | string[]): boolean {
    const p = context.value?.permissions;
    if (!p) return false;
    if (p === 'all') return true;
    return (Array.isArray(permission) ? permission : [permission]).some((x) => p.includes(x));
  }
  function feature(code: string): 'full' | 'read_only' | 'none' {
    return context.value?.entitlements.features[code] ?? 'none';
  }
  const hasFeature = (code: string, level: 'read' | 'write' = 'read') => {
    const a = feature(code);
    return level === 'read' ? a !== 'none' : a === 'full';
  };

  async function loadUser() {
    try {
      const me = await api.get<{ data: { user: typeof user.value; memberships: Membership[]; platformRole: string | null } }>('/me');
      user.value = me.data.user;
      memberships.value = me.data.memberships;
      platformRole.value = me.data.platformRole;
    } catch {
      user.value = null;
      memberships.value = [];
    }
    loaded.value = true;
  }

  async function selectOrganization(id: string | null) {
    organizationId.value = id;
    if (id) localStorage.setItem(ORG_KEY, id);
    else localStorage.removeItem(ORG_KEY);
    setApiOrganization(id);
    context.value = null;
    if (id) await loadContext();
  }

  async function loadContext() {
    if (!organizationId.value) return;
    const res = await api.get<{ data: TenantContextDto }>('/me/context');
    context.value = res.data;
  }

  /** Resolve which business to work in after login. */
  async function ensureOrganization(): Promise<boolean> {
    const active = memberships.value.filter((m) => m.status === 'active');
    if (!active.length) return false;
    const preferred = active.find((m) => m.organizationId === organizationId.value) ?? (active.length === 1 ? active[0] : null);
    if (!preferred) return false;
    if (preferred.organizationId !== context.value?.organization.id) await selectOrganization(preferred.organizationId);
    return true;
  }

  async function signOut() {
    await api.post('/auth/sign-out').catch(() => undefined);
    user.value = null;
    memberships.value = [];
    context.value = null;
    setApiOrganization(null);
  }

  setApiOrganization(organizationId.value);
  return { user, memberships, platformRole, context, loaded, organizationId, isAuthenticated, organization, currency, timezone, can, feature, hasFeature, loadUser, loadContext, selectOrganization, ensureOrganization, signOut };
});
