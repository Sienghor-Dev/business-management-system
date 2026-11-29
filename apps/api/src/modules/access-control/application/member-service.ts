import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ForbiddenError, NotFoundError, ValidationError } from '@bms/shared';
import type { AuthInstance } from '../../identity/infrastructure/auth';
import { emailLayout, type EmailSender } from '../../../shared/email';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { assertWithinLimit } from '../../tenancy/domain/limits';
import { MemberRepository, RoleRepository } from '../infrastructure/member-repository';

export class MemberService {
  constructor(
    private readonly scope: ServiceScope,
    private readonly auth: AuthInstance,
    private readonly email?: EmailSender,
    private readonly appUrl?: string,
  ) {}

  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new MemberRepository(db, this.orgId);
  }

  async list() {
    const rows = await this.repo().members();
    const assigned = await this.repo().rolesOfMembers(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, roles: assigned.filter((a) => a.memberId === r.id).map((a) => ({ id: a.roleId, name: a.roleName })) }));
  }

  private async getMember(tx: DbExecutor, memberId: string) {
    const m = await this.repo(tx).member(memberId);
    if (!m) throw new NotFoundError('User');
    return m;
  }

  private async validateRoles(tx: DbExecutor, roleIds: string[]) {
    const rows = await this.repo(tx).rolesByIds(roleIds);
    if (rows.length !== new Set(roleIds).size) throw new ValidationError('One or more roles do not exist', [{ path: 'roleIds', message: 'Unknown role' }]);
    if (rows.some((r) => r.isOwner) && !this.scope.tenant.isOwner) throw new ForbiddenError('Only the business owner can assign the owner role');
    return rows;
  }

  async create(input: { name: string; email: string; temporaryPassword?: string; roleIds: string[] }) {
    const ctx = await this.auth.$context;
    const invite = !input.temporaryPassword;
    if (invite && !this.email?.deliverable) throw new BusinessRuleError('Email delivery is not configured. Set a temporary password for this user instead.');
    const result = await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      assertWithinLimit(this.scope.tenant, 'users.max', await repo.activeMemberCount());
      const roleRows = await this.validateRoles(tx, input.roleIds);

      let existing = await repo.userByEmail(input.email);
      let createdNew = false;
      if (existing) {
        if (await repo.isMember(existing.id)) throw new BusinessRuleError('This person is already a member of the business');
      } else {
        // Invited users get an unusable random password until they choose their own via the emailed link.
        const hash = await ctx.password.hash(input.temporaryPassword ?? `${crypto.randomUUID()}${crypto.randomUUID()}`);
        existing = await repo.createUser({ id: crypto.randomUUID(), name: input.name, email: input.email }, hash);
        createdNew = true;
      }
      const member = await repo.addMember(existing.id, createdNew, input.roleIds);
      await audit(tx, this.scope, {
        action: 'user.created',
        entityType: 'member',
        entityId: member.id,
        summary: `${createdNew ? 'Created' : 'Added existing'} user ${input.email} with roles ${roleRows.map((r) => r.name).join(', ')}`,
      });
      return { id: member.id, userId: existing.id, existingAccount: !createdNew };
    });
    if (result.existingAccount) {
      await this.notifyAdded(input.email, input.name).catch(() => undefined);
    } else if (invite) {
      // Re-uses Better Auth's single-use, expiring reset token; the email is worded as an invitation.
      await this.auth.api.requestPasswordReset({ body: { email: input.email, redirectTo: `${this.appUrl}/reset-password` } });
    }
    return { ...result, invited: invite && !result.existingAccount };
  }

  private async notifyAdded(to: string, name: string) {
    if (!this.email?.deliverable) return;
    const { html, text } = emailLayout({
      heading: `You now have access to ${this.scope.tenant.organization.name}`,
      intro: `Hi ${name}, you've been added to ${this.scope.tenant.organization.name}. Sign in with your existing account to switch to it.`,
      actionLabel: 'Sign in',
      actionUrl: `${this.appUrl}/login`,
      footer: 'Questions about this access? Contact the business owner.',
    });
    await this.email.send({ to, subject: `Access to ${this.scope.tenant.organization.name}`, text, html });
  }

  async update(memberId: string, input: { name?: string; roleIds?: string[] }) {
    return this.scope.db.transaction(async (tx) => {
      const m = await this.getMember(tx, memberId);
      if (input.roleIds) {
        if (m.member.isOwner) throw new BusinessRuleError("The business owner's roles cannot be changed");
        if (m.member.id === this.scope.tenant.memberId) throw new BusinessRuleError('You cannot change your own roles');
        const roleRows = await this.validateRoles(tx, input.roleIds);
        await this.repo(tx).setRoles(memberId, input.roleIds);
        await audit(tx, this.scope, { action: 'user.roles_changed', entityType: 'member', entityId: memberId, summary: `Roles of ${m.user.email} set to ${roleRows.map((r) => r.name).join(', ')}` });
      }
      if (input.name && input.name !== m.user.name) {
        await this.assertSoleMembership(tx, m.user.id, 'rename');
        await this.repo(tx).renameUser(m.user.id, input.name);
        await audit(tx, this.scope, { action: 'user.renamed', entityType: 'member', entityId: memberId, summary: `Renamed ${m.user.email}`, changes: { name: { from: m.user.name, to: input.name } } });
      }
      return { id: memberId };
    });
  }

  async setStatus(memberId: string, status: 'active' | 'inactive') {
    return this.scope.db.transaction(async (tx) => {
      const m = await this.getMember(tx, memberId);
      if (m.member.isOwner) throw new BusinessRuleError('The business owner cannot be deactivated');
      if (m.member.id === this.scope.tenant.memberId) throw new BusinessRuleError('You cannot deactivate yourself');
      if (status === 'active' && m.member.status !== 'active') {
        assertWithinLimit(this.scope.tenant, 'users.max', await this.repo(tx).activeMemberCount());
      }
      await this.repo(tx).updateMember(memberId, { status, deactivatedAt: status === 'inactive' ? new Date() : null });
      await audit(tx, this.scope, { action: status === 'active' ? 'user.activated' : 'user.deactivated', entityType: 'member', entityId: memberId, summary: `${status === 'active' ? 'Activated' : 'Deactivated'} ${m.user.email}` });
      return { id: memberId, status };
    });
  }

  async resetPassword(memberId: string, temporaryPassword: string) {
    const ctx = await this.auth.$context;
    return this.scope.db.transaction(async (tx) => {
      const m = await this.getMember(tx, memberId);
      if (m.member.isOwner) throw new BusinessRuleError("The owner's password can only be changed by the owner");
      await this.assertSoleMembership(tx, m.user.id, 'reset the password of');
      const hash = await ctx.password.hash(temporaryPassword);
      await this.repo(tx).resetCredentials(m.user.id, hash);
      await this.repo(tx).updateMember(memberId, { mustChangePassword: true });
      await audit(tx, this.scope, { action: 'user.password_reset', entityType: 'member', entityId: memberId, summary: `Password reset for ${m.user.email}; sessions revoked` });
      return { id: memberId };
    });
  }

  /** A business may only manage credentials of users who belong to it alone. */
  private async assertSoleMembership(tx: DbExecutor, userId: string, action: string) {
    if ((await this.repo(tx).otherMembershipCount(userId)) > 0) throw new ForbiddenError(`This user also belongs to another business; you cannot ${action} them. They can manage their own account.`);
  }

  async activity(memberId: string, limit = 100) {
    const m = await this.getMember(this.scope.db, memberId);
    return this.repo().activity(m.user.id, limit);
  }
}

export class RoleService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new RoleRepository(db, this.scope.tenant.organizationId);
  }

  async list() {
    const repo = this.repo();
    const [rows, perms, counts] = await Promise.all([repo.roles(), repo.permissionsOfRoles(), repo.memberCounts()]);
    return rows.map((r) => ({
      ...r,
      permissions: perms.filter((p) => p.roleId === r.id).map((p) => p.code),
      memberCount: counts.find((c) => c.roleId === r.id)?.n ?? 0,
    }));
  }

  private async validatePermissions(tx: DbExecutor, codes: string[]) {
    if (!codes.length) return;
    const known = await this.repo(tx).knownPermissions(codes);
    if (known.length !== new Set(codes).size) throw new ValidationError('Unknown permission code', [{ path: 'permissions', message: 'Unknown permission' }]);
  }

  async create(input: { name: string; description?: string | null; permissions: string[] }) {
    return this.scope.db.transaction(async (tx) => {
      await this.validatePermissions(tx, input.permissions);
      const role = await this.repo(tx).insert({ name: input.name, description: input.description ?? null }, input.permissions);
      await audit(tx, this.scope, { action: 'role.created', entityType: 'role', entityId: role.id, summary: `Role "${input.name}" created`, changes: { permissions: input.permissions } });
      return role;
    });
  }

  async update(roleId: string, input: { name: string; description?: string | null; permissions: string[] }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const role = await repo.find(roleId, { lock: true });
      if (!role) throw new NotFoundError('Role');
      if (role.isOwner) throw new BusinessRuleError('The Business Owner role always has full access and cannot be edited');
      await this.validatePermissions(tx, input.permissions);
      const before = await repo.permissionsOf(roleId);
      await repo.update(roleId, { name: input.name, description: input.description ?? null });
      await repo.setPermissions(roleId, input.permissions);
      await audit(tx, this.scope, {
        action: 'role.updated',
        entityType: 'role',
        entityId: roleId,
        summary: `Role "${input.name}" updated`,
        changes: { added: input.permissions.filter((p) => !before.includes(p)), removed: before.filter((p) => !input.permissions.includes(p)) },
      });
      return { id: roleId };
    });
  }

  async remove(roleId: string) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const role = await repo.find(roleId);
      if (!role) throw new NotFoundError('Role');
      if (role.isSystem) throw new BusinessRuleError('Default roles cannot be deleted');
      if ((await repo.assignmentCount(roleId)) > 0) throw new BusinessRuleError('Remove this role from all users before deleting it');
      await repo.delete(roleId);
      await audit(tx, this.scope, { action: 'role.deleted', entityType: 'role', entityId: roleId, summary: `Role "${role.name}" deleted` });
    });
  }
}
