import { boolean, index, pgTable, primaryKey, text, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk, updatedAt } from './_helpers';
import { organizationMembers, organizations } from './tenancy';

/** Permission catalog mirrored from @bms/contracts by the seed. */
export const permissions = pgTable('permissions', {
  code: text().primaryKey(),
  featureCode: text().notNull(),
  groupName: text().notNull(),
  description: text().notNull(),
});

export const roles = pgTable(
  'roles',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    description: text(),
    templateKey: text(),
    isSystem: boolean().notNull().default(false),
    isOwner: boolean().notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.name), index().on(t.organizationId, t.templateKey)],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
    permissionCode: text()
      .notNull()
      .references(() => permissions.code, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.permissionCode] })],
);

export const memberRoles = pgTable(
  'member_roles',
  {
    memberId: uuid()
      .notNull()
      .references(() => organizationMembers.id, { onDelete: 'cascade' }),
    roleId: uuid()
      .notNull()
      .references(() => roles.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.memberId, t.roleId] }), index().on(t.roleId)],
);
