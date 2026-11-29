import { and, eq, sql } from 'drizzle-orm';
import { tables, type DbExecutor } from '@bms/database';
import type { PermissionCode } from '@bms/contracts';
import { ForbiddenError } from '@bms/shared';
import type { TenantContext } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';
import { loadEntitlements } from '../../subscriptions/application/entitlement-service';

/** Resolve the caller's membership, permissions and entitlements for one organization. */
export async function loadTenantContext(db: DbExecutor, userId: string, organizationId: string): Promise<TenantContext> {
  const [row] = await db
    .select({ member: tables.organizationMembers, org: tables.organizations })
    .from(tables.organizationMembers)
    .innerJoin(tables.organizations, eq(tables.organizations.id, tables.organizationMembers.organizationId))
    .where(and(eq(tables.organizationMembers.userId, userId), eq(tables.organizationMembers.organizationId, organizationId)))
    .limit(1);
  // Same response for "not a member" and "no such organization" — never reveal other tenants.
  if (!row) throw new ForbiddenError('You do not have access to this business');
  if (row.member.status !== 'active') throw new ForbiddenError('Your account in this business has been deactivated');
  if (row.org.status !== 'active') throw new ForbiddenError('This business has been suspended. Contact support.');

  const permRows = rowsOf<{ code: string }>(
    await db.execute(sql`
      SELECT DISTINCT rp.permission_code AS code
      FROM member_roles mr JOIN role_permissions rp ON rp.role_id = mr.role_id
      WHERE mr.member_id = ${row.member.id}
    `),
  );
  const entitlements = await loadEntitlements(db, organizationId);
  return {
    organizationId,
    organization: { id: row.org.id, name: row.org.name, baseCurrency: row.org.baseCurrency, timezone: row.org.timezone, status: row.org.status },
    userId,
    memberId: row.member.id,
    isOwner: row.member.isOwner,
    mustChangePassword: row.member.mustChangePassword,
    permissions: new Set(permRows.map((p) => p.code as PermissionCode)),
    entitlements,
  };
}
