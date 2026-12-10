import { computed, ref, watch } from 'vue';
import { defineStore } from 'pinia';
import type { ThemeConfig } from '@bms/design-tokens';
import { ApiError, api, setApiOrganization } from './api';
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
  settings: { allowNegativeStock: boolean; receiptHeader?: string | null; receiptFooter?: string | null; serviceChargePercent?: string; serviceChargeScope?: 'bills' | 'all'; tipsEnabled?: boolean; hiddenMenus?: string[] };
  capabilities: { email: boolean; attachments: boolean };
}

const ORG_KEY = 'bms.organizationId';
/**
 * Offline selling: the signed-in user and the business context, saved on this device only for businesses
 * with offline selling, so the till opens without the server. Cleared on sign-out.
 */
const OFFLINE_SESSION_KEY = 'bms.offlineSession';
interface MeData { user: { id: string; name: string; email: string } | null; memberships: Membership[]; platformRole: string | null }
interface OfflineSession { me: MeData; contexts: Record<string, TenantContextDto> }
const readOffline = (): OfflineSession | null => {
  try {
    return JSON.parse(localStorage.getItem(OFFLINE_SESSION_KEY) ?? 'null');
  } catch {
    return null;
  }
};
const isNetworkError = (e: unknown) => e instanceof ApiError && e.status === 0;

export const useSession = defineStore('session', () => {
  const user = ref<{ id: string; name: string; email: string } | null>(null);
  const memberships = ref<Membership[]>([]);
  const platformRole = ref<string | null>(null);
  const context = ref<TenantContextDto | null>(null);
  const loaded = ref(false);
  /** The session came from this device's saved copy because the server could not be reached. */
  const offlineSession = ref(false);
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
      const me = await api.get<{ data: MeData }>('/me');
      user.value = me.data.user;
      memberships.value = me.data.memberships;
      platformRole.value = me.data.platformRole;
      offlineSession.value = false;
      const saved = readOffline();
      if (saved) {
        if (saved.me.user?.id === me.data.user?.id) localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify({ ...saved, me: me.data }));
        else localStorage.removeItem(OFFLINE_SESSION_KEY);
      }
    } catch (e) {
      const saved = isNetworkError(e) ? readOffline() : null;
      user.value = saved?.me.user ?? null;
      memberships.value = saved?.me.memberships ?? [];
      platformRole.value = saved?.me.platformRole ?? null;
      offlineSession.value = !!saved;
    }
    loaded.value = true;
  }

  function saveOffline(ctx: TenantContextDto) {
    const saved = readOffline() ?? { me: { user: user.value, memberships: memberships.value, platformRole: platformRole.value }, contexts: {} };
    if (ctx.entitlements.features['pos_advanced.offline'] && ctx.entitlements.features['pos_advanced.offline'] !== 'none') saved.contexts[ctx.organization.id] = ctx;
    else delete saved.contexts[ctx.organization.id];
    if (Object.keys(saved.contexts).length) localStorage.setItem(OFFLINE_SESSION_KEY, JSON.stringify({ ...saved, me: { user: user.value, memberships: memberships.value, platformRole: platformRole.value } }));
    else localStorage.removeItem(OFFLINE_SESSION_KEY);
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
    try {
      const res = await api.get<{ data: TenantContextDto }>('/me/context');
      context.value = res.data;
      saveOffline(res.data);
    } catch (e) {
      const saved = isNetworkError(e) ? readOffline()?.contexts[organizationId.value] : undefined;
      if (!saved) throw e;
      context.value = saved;
      offlineSession.value = true;
    }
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
    localStorage.removeItem(OFFLINE_SESSION_KEY);
    offlineSession.value = false;
    user.value = null;
    memberships.value = [];
    context.value = null;
    setApiOrganization(null);
  }

  setApiOrganization(organizationId.value);
  return { user, memberships, platformRole, context, loaded, offlineSession, organizationId, isAuthenticated, organization, currency, timezone, can, feature, hasFeature, loadUser, loadContext, selectOrganization, ensureOrganization, signOut };
});
