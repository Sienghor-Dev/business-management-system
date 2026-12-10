import { and, eq, inArray, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { rowsOf } from '../../../shared/sequences';
import { TenantRepository } from '../../../shared/repository';

const { customerGroups, customerGroupMembers, customers } = tables;

/** Customer groups and who is in them. */
export class GroupRepository extends TenantRepository {
  async list() {
    return rowsOf<{ id: string; name: string; description: string | null; memberCount: number; telegramCount: number }>(
      await this.db.execute(sql`
        SELECT g.id, g.name, g.description,
               count(c.id)::int AS "memberCount", count(c.telegram_chat_id)::int AS "telegramCount"
        FROM customer_groups g
        LEFT JOIN customer_group_members m ON m.group_id = g.id
        LEFT JOIN customers c ON c.id = m.customer_id AND c.active
        WHERE g.organization_id = ${this.organizationId}
        GROUP BY g.id ORDER BY lower(g.name)`),
    );
  }

  async find(id: string) {
    const [g] = await this.db.select().from(customerGroups).where(and(eq(customerGroups.id, id), eq(customerGroups.organizationId, this.organizationId)));
    return g ?? null;
  }

  async findByName(name: string, exceptId?: string) {
    const [g] = await this.db
      .select({ id: customerGroups.id })
      .from(customerGroups)
      .where(and(eq(customerGroups.organizationId, this.organizationId), sql`lower(${customerGroups.name}) = lower(${name})`, exceptId ? sql`${customerGroups.id} <> ${exceptId}` : undefined));
    return g ?? null;
  }

  async insert(v: { name: string; description: string | null }) {
    const [g] = await this.db.insert(customerGroups).values({ ...v, organizationId: this.organizationId }).returning();
    return g!;
  }

  async update(id: string, v: { name: string; description: string | null }) {
    const [g] = await this.db.update(customerGroups).set(v).where(and(eq(customerGroups.id, id), eq(customerGroups.organizationId, this.organizationId))).returning();
    return g!;
  }

  async remove(id: string) {
    await this.db.delete(customerGroups).where(and(eq(customerGroups.id, id), eq(customerGroups.organizationId, this.organizationId)));
  }

  /** Of these customers, the ids that belong to this business. */
  async ownCustomers(ids: string[]) {
    if (!ids.length) return [];
    return (await this.db.select({ id: customers.id }).from(customers).where(and(eq(customers.organizationId, this.organizationId), inArray(customers.id, ids)))).map((r) => r.id);
  }

  /** Groups of this business among these ids. */
  async ownGroups(ids: string[]) {
    if (!ids.length) return [];
    return (await this.db.select({ id: customerGroups.id }).from(customerGroups).where(and(eq(customerGroups.organizationId, this.organizationId), inArray(customerGroups.id, ids)))).map((r) => r.id);
  }

  async addMembers(groupId: string, customerIds: string[]) {
    if (!customerIds.length) return 0;
    const rows = await this.db
      .insert(customerGroupMembers)
      .values(customerIds.map((customerId) => ({ groupId, customerId, organizationId: this.organizationId })))
      .onConflictDoNothing()
      .returning({ id: customerGroupMembers.customerId });
    return rows.length;
  }

  async removeMembers(groupId: string, customerIds: string[]) {
    if (!customerIds.length) return 0;
    const rows = await this.db
      .delete(customerGroupMembers)
      .where(and(eq(customerGroupMembers.groupId, groupId), eq(customerGroupMembers.organizationId, this.organizationId), inArray(customerGroupMembers.customerId, customerIds)))
      .returning({ id: customerGroupMembers.customerId });
    return rows.length;
  }

  /** The groups a customer is in. */
  async groupsOf(customerId: string) {
    return this.db
      .select({ id: customerGroups.id, name: customerGroups.name })
      .from(customerGroupMembers)
      .innerJoin(customerGroups, eq(customerGroups.id, customerGroupMembers.groupId))
      .where(and(eq(customerGroupMembers.customerId, customerId), eq(customerGroupMembers.organizationId, this.organizationId)))
      .orderBy(sql`lower(${customerGroups.name})`);
  }

  async setGroupsOf(customerId: string, groupIds: string[]) {
    await this.db.delete(customerGroupMembers).where(and(eq(customerGroupMembers.customerId, customerId), eq(customerGroupMembers.organizationId, this.organizationId)));
    if (groupIds.length) await this.db.insert(customerGroupMembers).values(groupIds.map((groupId) => ({ groupId, customerId, organizationId: this.organizationId })));
  }
}
