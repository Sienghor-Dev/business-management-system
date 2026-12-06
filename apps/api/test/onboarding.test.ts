import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { count, eq } from 'drizzle-orm';
import { tables, type Database } from '@bms/database';
import { BusinessOnboarding } from '../src/modules/onboarding/application/business-onboarding';
import type { OnboardingPorts } from '../src/modules/onboarding/application/ports';
import { createBusinessOnboarding } from '../src/modules/integrations';
import { PASSWORD, setupTestApp, type TestContext } from './helpers';

/**
 * Registration / onboarding after the F-16 refactor: the orchestrator owns the transaction and
 * calls tenancy, access control and subscriptions only through ports.
 */
describe('onboarding orchestrator (ports, unit)', () => {
  const meta = { requestId: 'r1', ipAddress: null, userAgent: null };
  const fakeDb = (log: string[]) =>
    ({
      transaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
        log.push('begin');
        try {
          const r = await fn('TX');
          log.push('commit');
          return r;
        } catch (e) {
          log.push('rollback');
          throw e;
        }
      },
    }) as unknown as Database;
  const ports = (log: string[], overrides: Partial<{ ownerRoleId: string; failPlan: boolean }> = {}): OnboardingPorts => ({
    organizations: {
      createOrganization: async (tx, i) => (log.push(`org:${String(tx)}:${i.name}:${i.createdBy}`), { organization: { id: 'o1', name: i.name }, location: { id: 'l1' } }),
      addOwner: async (tx, o, u, r) => (log.push(`owner:${o}:${u}:${r}`), { memberId: 'm1' }),
      installDefaultUnits: async (_tx, o) => void log.push(`units:${o}`),
      recordRegistration: async (_tx, i) => void log.push(`audit:${i.organizationId}:${i.actorUserId}`),
    },
    roles: { installDefaultRoles: async (_tx, o) => (log.push(`roles:${o}`), { ownerRoleId: overrides.ownerRoleId ?? 'role-owner' }) },
    plans: {
      activateDefaultPlan: async (_tx, o, u) => {
        if (overrides.failPlan) throw new Error('no default plan');
        log.push(`plan:${o}:${u}`);
      },
    },
  });

  it('provisions business, roles, owner membership, units, free plan and audit in one transaction, in order', async () => {
    const log: string[] = [];
    const r = await new BusinessOnboarding(ports(log)).provisionBusiness(fakeDb(log), { id: 'u1' }, { name: 'Shop' }, meta);
    expect(r).toEqual({ organization: { id: 'o1', name: 'Shop' }, location: { id: 'l1' }, memberId: 'm1' });
    expect(log).toEqual(['begin', 'org:TX:Shop:u1', 'roles:o1', 'owner:o1:u1:role-owner', 'units:o1', 'plan:o1:u1', 'audit:o1:u1', 'commit']);
  });

  it('a failing step rolls the whole transaction back and propagates the error', async () => {
    const log: string[] = [];
    await expect(new BusinessOnboarding(ports(log, { failPlan: true })).provisionBusiness(fakeDb(log), { id: 'u1' }, { name: 'Shop' }, meta)).rejects.toThrow('no default plan');
    expect(log.at(-1)).toBe('rollback');
    expect(log).not.toContain('commit');
  });

  it('refuses to create an owner without an owner role', async () => {
    const log: string[] = [];
    await expect(new BusinessOnboarding(ports(log, { ownerRoleId: '' })).provisionBusiness(fakeDb(log), { id: 'u1' }, { name: 'Shop' }, meta)).rejects.toThrow(/owner role/);
    expect(log).not.toContain('commit');
  });
});

describe('registration and onboarding (API, real wiring)', () => {
  let ctx: TestContext;
  beforeAll(async () => {
    ctx = await setupTestApp();
  });
  afterAll(async () => ctx?.close());

  const countOf = async (t: typeof tables.organizations | typeof tables.subscriptions | typeof tables.organizationMembers) => (await ctx.db.select({ n: count() }).from(t))[0]!.n;

  it('registration keeps its contract: owner, default roles, owner role assigned, free plan, audited', async () => {
    const res = await ctx.client().post('/registration', { name: 'Dara', email: 'dara@example.com', password: PASSWORD, businessName: 'Dara Mart' });
    expect(res.status).toBe(201);
    expect(Object.keys(res.body.data).sort()).toEqual(['organization', 'user']);
    expect(res.body.data.organization).toEqual({ id: expect.any(String), name: 'Dara Mart' });
    expect(res.headers.getSetCookie().length).toBeGreaterThan(0);
    const orgId = res.body.data.organization.id as string;

    const [member] = await ctx.db.select().from(tables.organizationMembers).where(eq(tables.organizationMembers.organizationId, orgId));
    expect(member!.isOwner).toBe(true);
    const roles = await ctx.db.select().from(tables.roles).where(eq(tables.roles.organizationId, orgId));
    const owner = roles.find((r) => r.templateKey === 'owner')!;
    expect(owner.isOwner).toBe(true);
    const assigned = await ctx.db.select().from(tables.memberRoles).where(eq(tables.memberRoles.memberId, member!.id));
    expect(assigned.map((a) => a.roleId)).toEqual([owner.id]);
    const subs = await ctx.db.select().from(tables.subscriptions).where(eq(tables.subscriptions.organizationId, orgId));
    expect(subs.map((s) => s.status)).toEqual(['free']);
    const auditRows = await ctx.db.select().from(tables.auditLogs).where(eq(tables.auditLogs.organizationId, orgId));
    expect(auditRows.map((a) => a.action)).toContain('organization.created');

    const c = await ctx.signIn('dara@example.com', PASSWORD, orgId);
    const me = await c.get('/me/context');
    expect(me.status).toBe(200);
    expect(me.body.data.member.isOwner).toBe(true);
    expect(me.body.data.theme.primary).toMatch(/^#/);
  });

  it('rolls back every business record when a later step fails (no default plan configured)', async () => {
    const owner = await ctx.registerBusiness();
    const before = { orgs: await countOf(tables.organizations), subs: await countOf(tables.subscriptions), members: await countOf(tables.organizationMembers) };
    await ctx.db.update(tables.plans).set({ isDefault: false }).where(eq(tables.plans.isDefault, true));
    try {
      const res = await owner.post('/organizations', { businessName: 'Second shop' });
      expect(res.status).toBe(422);
      expect({ orgs: await countOf(tables.organizations), subs: await countOf(tables.subscriptions), members: await countOf(tables.organizationMembers) }).toEqual(before);
    } finally {
      await ctx.db.update(tables.plans).set({ isDefault: true }).where(eq(tables.plans.code, 'free'));
    }
    // Recovery path: the same signed-in user can create the business once the plan exists again.
    const res = await owner.post('/organizations', { businessName: 'Second shop' });
    expect(res.status).toBe(201);
  });

  it('a second business is isolated from the first; each has its own owner role and plan', async () => {
    const a = await ctx.registerBusiness({ businessName: 'A' });
    const extra = await a.post('/organizations', { businessName: 'A2' });
    expect(extra.status).toBe(201);
    const roleOrgs = await ctx.db.select({ o: tables.roles.organizationId }).from(tables.roles).where(eq(tables.roles.templateKey, 'owner'));
    expect(roleOrgs.filter((r) => r.o === extra.body.data.id)).toHaveLength(1);
    a.orgId = extra.body.data.id;
    expect((await a.get('/subscription')).status).toBe(200);
    const b = await ctx.registerBusiness({ businessName: 'B' });
    b.orgId = extra.body.data.id;
    expect((await b.get('/products')).status).toBe(403);
  });

  it('the composition root wires every port (no lazy lookup)', () => {
    const onboarding = createBusinessOnboarding() as unknown as { ports: OnboardingPorts };
    expect(Object.keys(onboarding.ports).sort()).toEqual(['organizations', 'plans', 'roles']);
  });
});
