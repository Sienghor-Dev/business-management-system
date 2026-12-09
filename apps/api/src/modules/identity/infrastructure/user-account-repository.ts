import { eq } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';

/** A signed-in person's own account data across the businesses they belong to (user-scoped, not tenant-scoped). */
export class UserAccountRepository {
  constructor(
    private readonly db: DbExecutor,
    private readonly userId: string,
  ) {}

  memberships() {
    const m = tables.organizationMembers;
    const o = tables.organizations;
    return this.db
      .select({ organizationId: o.id, name: o.name, status: m.status, isOwner: m.isOwner, onboardingCompleted: o.onboardingCompletedAt })
      .from(m)
      .innerJoin(o, eq(o.id, m.organizationId))
      .where(eq(m.userId, this.userId))
      .orderBy(m.createdAt);
  }

  /** How this person can sign in: with a password, with Google, or both. */
  async signInMethods() {
    const rows = await this.db.select({ providerId: tables.account.providerId }).from(tables.account).where(eq(tables.account.userId, this.userId));
    return { password: rows.some((r) => r.providerId === 'credential'), google: rows.some((r) => r.providerId === 'google') };
  }

  async platformRole() {
    const [a] = await this.db.select().from(tables.platformAdmins).where(eq(tables.platformAdmins.userId, this.userId)).limit(1);
    return a?.role ?? null;
  }

  /** Preferences of one of this user's memberships; records activity. */
  async touchMembership(memberId: string) {
    const [m] = await this.db.update(tables.organizationMembers).set({ lastActiveAt: new Date() }).where(eq(tables.organizationMembers.id, memberId)).returning({ preferences: tables.organizationMembers.preferences, userId: tables.organizationMembers.userId });
    return m && m.userId === this.userId ? m.preferences : null;
  }

  async setPreferences(memberId: string, preferences: Record<string, unknown>) {
    const [m] = await this.db.select({ userId: tables.organizationMembers.userId }).from(tables.organizationMembers).where(eq(tables.organizationMembers.id, memberId));
    if (m?.userId !== this.userId) return;
    await this.db.update(tables.organizationMembers).set({ preferences: preferences as never }).where(eq(tables.organizationMembers.id, memberId));
  }

  /** After the user sets their own password, temporary-password flags are cleared in every business. */
  async clearMustChangePassword() {
    await this.db.update(tables.organizationMembers).set({ mustChangePassword: false }).where(eq(tables.organizationMembers.userId, this.userId));
  }
}
