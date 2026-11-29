import { and, count, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

const { organizationMembers: members, memberRoles, roles, user } = tables;

/**
 * Memberships of this organization and their roles. User accounts and
 * credentials are global (a person can belong to several businesses); the
 * service only touches them for users who belong to this business alone.
 */
export class MemberRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  members() {
    return this.db
      .select({ id: members.id, userId: members.userId, name: user.name, email: user.email, status: members.status, isOwner: members.isOwner, mustChangePassword: members.mustChangePassword, lastActiveAt: members.lastActiveAt, createdAt: members.createdAt })
      .from(members)
      .innerJoin(user, eq(user.id, members.userId))
      .where(eq(members.organizationId, this.org))
      .orderBy(members.createdAt);
  }

  rolesOfMembers(memberIds: string[]) {
    if (!memberIds.length) return Promise.resolve([] as { memberId: string; roleId: string; roleName: string }[]);
    return this.db
      .select({ memberId: memberRoles.memberId, roleId: roles.id, roleName: roles.name })
      .from(memberRoles)
      .innerJoin(roles, eq(roles.id, memberRoles.roleId))
      .where(and(eq(roles.organizationId, this.org), inArray(memberRoles.memberId, memberIds)));
  }

  async member(memberId: string) {
    const [m] = await this.db
      .select({ member: members, user })
      .from(members)
      .innerJoin(user, eq(user.id, members.userId))
      .where(and(eq(members.id, memberId), eq(members.organizationId, this.org)))
      .limit(1);
    return m ?? null;
  }

  async activeMemberCount() {
    const [r] = await this.db.select({ value: count() }).from(members).where(and(eq(members.organizationId, this.org), eq(members.status, 'active')));
    return r?.value ?? 0;
  }

  rolesByIds(roleIds: string[]) {
    return this.db.select().from(roles).where(and(eq(roles.organizationId, this.org), inArray(roles.id, roleIds)));
  }

  async userByEmail(email: string) {
    const [u] = await this.db.select().from(user).where(eq(user.email, email)).limit(1);
    return u ?? null;
  }

  async isMember(userId: string) {
    const [m] = await this.db.select({ id: members.id }).from(members).where(and(eq(members.organizationId, this.org), eq(members.userId, userId)));
    return !!m;
  }

  /** Create a user with an email/password credential. */
  async createUser(values: { id: string; name: string; email: string }, passwordHash: string) {
    const now = new Date();
    const [u] = await this.db.insert(user).values({ ...values, emailVerified: false, createdAt: now, updatedAt: now }).returning();
    await this.db.insert(tables.account).values({ id: crypto.randomUUID(), accountId: values.id, providerId: 'credential', userId: values.id, password: passwordHash, createdAt: now, updatedAt: now });
    return u!;
  }

  async addMember(userId: string, mustChangePassword: boolean, roleIds: string[]) {
    const [m] = await this.db.insert(members).values({ organizationId: this.org, userId, mustChangePassword, preferences: { colorMode: 'system' } }).returning();
    await this.setRoles(m!.id, roleIds);
    return m!;
  }

  async setRoles(memberId: string, roleIds: string[]) {
    await this.db.delete(memberRoles).where(eq(memberRoles.memberId, memberId));
    if (roleIds.length) await this.db.insert(memberRoles).values(roleIds.map((roleId) => ({ memberId, roleId })));
  }

  async updateMember(memberId: string, values: Partial<typeof members.$inferInsert>) {
    await this.db.update(members).set(values).where(and(eq(members.id, memberId), eq(members.organizationId, this.org)));
  }

  async renameUser(userId: string, name: string) {
    await this.db.update(user).set({ name }).where(eq(user.id, userId));
  }

  /** Replace the password and sign the user out everywhere. */
  async resetCredentials(userId: string, passwordHash: string) {
    await this.db.update(tables.account).set({ password: passwordHash }).where(and(eq(tables.account.userId, userId), eq(tables.account.providerId, 'credential')));
    await this.db.delete(tables.session).where(eq(tables.session.userId, userId));
  }

  /** Memberships the user has in other organizations. */
  async otherMembershipCount(userId: string) {
    const [r] = await this.db.select({ value: count() }).from(members).where(and(eq(members.userId, userId), ne(members.organizationId, this.org)));
    return r?.value ?? 0;
  }

  activity(userId: string, limit: number) {
    return this.db
      .select()
      .from(tables.auditLogs)
      .where(and(eq(tables.auditLogs.organizationId, this.org), eq(tables.auditLogs.actorUserId, userId)))
      .orderBy(desc(tables.auditLogs.createdAt))
      .limit(limit);
  }
}

/** Roles of this organization and their permission sets. */
export class RoleRepository extends TenantRepository {
  private get org() {
    return this.organizationId;
  }

  roles() {
    return this.db.select().from(roles).where(eq(roles.organizationId, this.org)).orderBy(roles.createdAt);
  }

  permissionsOfRoles() {
    return this.db
      .select({ roleId: tables.rolePermissions.roleId, code: tables.rolePermissions.permissionCode })
      .from(tables.rolePermissions)
      .innerJoin(roles, eq(roles.id, tables.rolePermissions.roleId))
      .where(eq(roles.organizationId, this.org));
  }

  memberCounts() {
    return this.db
      .select({ roleId: memberRoles.roleId, n: sql<number>`count(*)::int` })
      .from(memberRoles)
      .innerJoin(roles, eq(roles.id, memberRoles.roleId))
      .where(eq(roles.organizationId, this.org))
      .groupBy(memberRoles.roleId);
  }

  async find(roleId: string, opts: { lock?: boolean } = {}) {
    const q = this.db.select().from(roles).where(and(eq(roles.id, roleId), eq(roles.organizationId, this.org)));
    const [r] = opts.lock ? await q.for('update') : await q;
    return r ?? null;
  }

  /** Permission codes from the catalog that exist. */
  async knownPermissions(codes: string[]) {
    const rows = await this.db.select({ code: tables.permissions.code }).from(tables.permissions).where(inArray(tables.permissions.code, codes));
    return rows.map((r) => r.code);
  }

  async insert(values: { name: string; description: string | null }, permissions: string[]) {
    const [role] = await this.db.insert(roles).values({ ...values, organizationId: this.org }).returning();
    await this.setPermissions(role!.id, permissions);
    return role!;
  }

  async update(roleId: string, values: { name: string; description: string | null }) {
    await this.db.update(roles).set(values).where(and(eq(roles.id, roleId), eq(roles.organizationId, this.org)));
  }

  async permissionsOf(roleId: string) {
    return (await this.db.select().from(tables.rolePermissions).where(eq(tables.rolePermissions.roleId, roleId))).map((p) => p.permissionCode);
  }

  async setPermissions(roleId: string, codes: string[]) {
    await this.db.delete(tables.rolePermissions).where(eq(tables.rolePermissions.roleId, roleId));
    if (codes.length) await this.db.insert(tables.rolePermissions).values([...new Set(codes)].map((permissionCode) => ({ roleId, permissionCode })));
  }

  async assignmentCount(roleId: string) {
    const [r] = await this.db.select({ value: count() }).from(memberRoles).where(eq(memberRoles.roleId, roleId));
    return r?.value ?? 0;
  }

  async delete(roleId: string) {
    await this.db.delete(roles).where(and(eq(roles.id, roleId), eq(roles.organizationId, this.org)));
  }
}
