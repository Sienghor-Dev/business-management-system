import { and, eq } from 'drizzle-orm';
import { ALL_PERMISSION_CODES, MODULES, ROLE_TEMPLATES, type RoleTemplate } from '@bms/contracts';
import { tables, type DbExecutor } from '@bms/database';
import type { EntitlementSnapshot } from '../../../shared/context';

async function installTemplate(tx: DbExecutor, organizationId: string, template: RoleTemplate) {
  const [existing] = await tx
    .select({ id: tables.roles.id })
    .from(tables.roles)
    .where(and(eq(tables.roles.organizationId, organizationId), eq(tables.roles.templateKey, template.key)))
    .limit(1);
  if (existing) return existing.id;
  const [role] = await tx
    .insert(tables.roles)
    .values({
      organizationId,
      name: template.name,
      description: template.description,
      templateKey: template.key,
      isSystem: true,
      isOwner: template.owner ?? false,
    })
    .onConflictDoNothing()
    .returning({ id: tables.roles.id });
  if (!role) return null; // a custom role already uses this name
  const codes = template.permissions === 'all' ? ALL_PERMISSION_CODES : template.permissions;
  if (codes.length) {
    await tx.insert(tables.rolePermissions).values(codes.map((permissionCode) => ({ roleId: role.id, permissionCode })));
  }
  return role.id;
}

/** Default roles for every new business. Returns template key → role id. */
export async function installBaseRoles(tx: DbExecutor, organizationId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const t of ROLE_TEMPLATES.filter((r) => !r.module)) {
    const id = await installTemplate(tx, organizationId, t);
    if (id) out.set(t.key, id);
  }
  return out;
}

/**
 * Module-specific roles (e.g. Accountant) are introduced when the business
 * gains the module — without changing the permission system itself. Idempotent.
 */
export async function installModuleRoleTemplates(tx: DbExecutor, organizationId: string, entitlements: EntitlementSnapshot) {
  for (const t of ROLE_TEMPLATES.filter((r) => r.module)) {
    const mod = MODULES.find((m) => m.code === t.module);
    const entitled = mod?.features.some((f) => entitlements.features[f.code] === 'full');
    if (entitled) await installTemplate(tx, organizationId, t);
  }
}
