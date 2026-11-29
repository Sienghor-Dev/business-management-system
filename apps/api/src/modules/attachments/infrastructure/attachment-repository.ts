import { and, asc, eq } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';

export type AttachableTable = 'expenses' | 'purchases' | 'journalEntries';

export class AttachmentRepository extends TenantRepository {
  /** Status of the parent document an attachment belongs to (null if not in this organization). */
  async documentStatus(table: AttachableTable, id: string) {
    const t = tables[table];
    const [row] = await this.db.select({ id: t.id, status: t.status }).from(t).where(and(eq(t.id, id), eq(t.organizationId, this.organizationId)));
    return row ?? null;
  }

  list(entityType: string, entityId: string) {
    const a = tables.attachments;
    return this.db
      .select({ a, uploadedByName: tables.user.name })
      .from(a)
      .leftJoin(tables.user, eq(tables.user.id, a.uploadedBy))
      .where(and(eq(a.organizationId, this.organizationId), eq(a.entityType, entityType), eq(a.entityId, entityId)))
      .orderBy(asc(a.createdAt));
  }

  async find(id: string) {
    const [a] = await this.db.select().from(tables.attachments).where(and(eq(tables.attachments.id, id), eq(tables.attachments.organizationId, this.organizationId)));
    return a ?? null;
  }

  async insert(values: Omit<typeof tables.attachments.$inferInsert, 'organizationId'>) {
    const [row] = await this.db.insert(tables.attachments).values({ ...values, organizationId: this.organizationId }).returning();
    return row!;
  }

  async delete(id: string) {
    await this.db.delete(tables.attachments).where(and(eq(tables.attachments.id, id), eq(tables.attachments.organizationId, this.organizationId)));
  }
}
