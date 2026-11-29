import { describe, expect, it } from 'vitest';
import { nextStatus, resolveEntitlements, type SubscriptionFacts } from './entitlements';

const now = new Date('2026-06-15T00:00:00Z');
const sub = (over: Partial<SubscriptionFacts>): SubscriptionFacts => ({
  id: 's', planId: 'free', planCode: 'free', planName: 'Free', status: 'free',
  currentPeriodEnd: null, trialEndsAt: null, graceEndsAt: null, ...over,
});
const planFeatures = new Map([
  ['free', ['inventory.products', 'sales.pos']],
  ['fin', ['finance.ledger', 'finance.expenses']],
]);
const planLimits = new Map([
  ['free', [{ key: 'users.max', value: 5 }, { key: 'locations.max', value: 1 }]],
  ['fin', [{ key: 'users.max', value: 15 }]],
  ['multi', [{ key: 'locations.max', value: null }]],
]);

describe('resolveEntitlements', () => {
  it('free plan grants stock features only, core always on', () => {
    const r = resolveEntitlements({ subscriptions: [sub({})], planFeatures, planLimits, overrides: [], now });
    expect(r.features['inventory.products']).toBe('full');
    expect(r.features['finance.ledger']).toBeUndefined();
    expect(r.features['core.users']).toBe('full');
    expect(r.limits['users.max']).toBe(5);
  });

  it('active add-on grants features and raises limits', () => {
    const r = resolveEntitlements({
      subscriptions: [sub({}), sub({ id: 'f', planId: 'fin', status: 'active', currentPeriodEnd: new Date('2026-07-01') })],
      planFeatures, planLimits, overrides: [], now,
    });
    expect(r.features['finance.ledger']).toBe('full');
    expect(r.limits['users.max']).toBe(15);
  });

  it('unlimited (null) wins over numeric limits', () => {
    const r = resolveEntitlements({
      subscriptions: [sub({}), sub({ id: 'm', planId: 'multi', status: 'active' })],
      planFeatures, planLimits, overrides: [], now,
    });
    expect(r.limits['locations.max']).toBeNull();
  });

  it('expired or ended subscriptions leave read-only access to history', () => {
    for (const s of [
      sub({ planId: 'fin', status: 'expired' }),
      sub({ planId: 'fin', status: 'trial', trialEndsAt: new Date('2026-06-01') }),
      sub({ planId: 'fin', status: 'cancelled', currentPeriodEnd: new Date('2026-06-01') }),
      sub({ planId: 'fin', status: 'grace_period', graceEndsAt: new Date('2026-06-10') }),
    ]) {
      const r = resolveEntitlements({ subscriptions: [s], planFeatures, planLimits, overrides: [], now });
      expect(r.features['finance.ledger'], s.status).toBe('read_only');
    }
  });

  it('cancelled keeps full access until period end; pending grants nothing', () => {
    const c = resolveEntitlements({ subscriptions: [sub({ planId: 'fin', status: 'cancelled', currentPeriodEnd: new Date('2026-07-01') })], planFeatures, planLimits, overrides: [], now });
    expect(c.features['finance.ledger']).toBe('full');
    const p = resolveEntitlements({ subscriptions: [sub({ planId: 'fin', status: 'pending' })], planFeatures, planLimits, overrides: [], now });
    expect(p.features['finance.ledger']).toBeUndefined();
  });

  it('applies grant/revoke overrides, ignoring expired ones', () => {
    const r = resolveEntitlements({
      subscriptions: [sub({})], planFeatures, planLimits, now,
      overrides: [
        { featureCode: 'finance.expenses', mode: 'grant', expiresAt: null },
        { featureCode: 'finance.ledger', mode: 'grant', expiresAt: new Date('2026-01-01') },
        { featureCode: 'sales.pos', mode: 'revoke', expiresAt: null },
      ],
    });
    expect(r.features['finance.expenses']).toBe('full');
    expect(r.features['finance.ledger']).toBeUndefined();
    expect(r.features['sales.pos']).toBe('read_only');
  });
});

describe('nextStatus', () => {
  const base = { ...sub({ planId: 'fin' }), graceDays: 7 };
  it('moves active → grace → expired', () => {
    const g = nextStatus({ ...base, status: 'active', currentPeriodEnd: new Date('2026-06-14') }, now);
    expect(g?.status).toBe('grace_period');
    expect(g?.graceEndsAt?.toISOString()).toBe('2026-06-21T00:00:00.000Z');
    expect(nextStatus({ ...base, status: 'grace_period', graceEndsAt: new Date('2026-06-14') }, now)?.status).toBe('expired');
  });
  it('expires ended trials and leaves free alone', () => {
    expect(nextStatus({ ...base, status: 'trial', trialEndsAt: new Date('2026-06-01') }, now)?.status).toBe('expired');
    expect(nextStatus({ ...base, status: 'free' }, now)).toBeNull();
  });
});
