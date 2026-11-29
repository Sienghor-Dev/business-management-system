import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { CatalogRepository } from '../infrastructure/catalog-repository';

/** Categories (parent/child) and units of measure. */
export class CatalogService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new CatalogRepository(db, this.scope.tenant.organizationId);
  }

  async listCategories() {
    const rows = await this.repo().categoriesWithCounts();
    return rows.map((r) => ({ id: r.id as string, name: r.name as string, parentId: r.parent_id as string | null, description: r.description as string | null, active: r.active as boolean, productCount: r.product_count as number }));
  }

  private async assertParent(tx: DbExecutor, parentId: string | null | undefined, selfId?: string) {
    if (!parentId) return;
    if (parentId === selfId) throw new BusinessRuleError('A category cannot be its own parent');
    const repo = this.repo(tx);
    if (!(await repo.findCategory(parentId))) throw new NotFoundError('Parent category');
    // Reject cycles: the new parent must not be a descendant of this category.
    if (selfId && (await repo.descendantIds(selfId)).includes(parentId)) throw new BusinessRuleError('A category cannot be moved under its own sub-category');
  }

  async createCategory(input: { name: string; parentId?: string | null; description?: string | null; active: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      await this.assertParent(tx, input.parentId);
      const row = await this.repo(tx).insertCategory({ ...input, parentId: input.parentId ?? null });
      await audit(tx, this.scope, { action: 'category.created', entityType: 'category', entityId: row.id, summary: `Category "${row.name}" created` });
      return row;
    });
  }

  async updateCategory(id: string, input: { name?: string; parentId?: string | null; description?: string | null; active?: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const cat = await this.repo(tx).findCategory(id);
      if (!cat) throw new NotFoundError('Category');
      if (input.parentId !== undefined) await this.assertParent(tx, input.parentId, id);
      const row = await this.repo(tx).updateCategory(id, input);
      await audit(tx, this.scope, { action: 'category.updated', entityType: 'category', entityId: id, summary: `Category "${row.name}" updated`, changes: diff(cat, input) });
      return row;
    });
  }

  listUnits() {
    return this.repo().units();
  }

  async createUnit(input: { code: string; name: string; allowFraction: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const row = await this.repo(tx).insertUnit({ ...input, code: input.code.toLowerCase() });
      await audit(tx, this.scope, { action: 'unit.created', entityType: 'unit', entityId: row.id, summary: `Unit "${row.code}" created` });
      return row;
    });
  }

  async updateUnit(id: string, input: { code?: string; name?: string; allowFraction?: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const row = await this.repo(tx).updateUnit(id, { ...input, ...(input.code ? { code: input.code.toLowerCase() } : {}) });
      if (!row) throw new NotFoundError('Unit');
      await audit(tx, this.scope, { action: 'unit.updated', entityType: 'unit', entityId: id, summary: `Unit "${row.code}" updated` });
      return row;
    });
  }
}
