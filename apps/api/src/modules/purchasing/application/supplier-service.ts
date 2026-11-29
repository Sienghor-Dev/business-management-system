import type { DbExecutor } from '@bms/database';
import { NotFoundError } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { SupplierRepository, type SupplierValues } from '../infrastructure/supplier-repository';

export class SupplierService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new SupplierRepository(db, this.scope.tenant.organizationId);
  }

  /** Suppliers with outstanding payables (posted bills + approved expenses). */
  list(search?: string) {
    return this.repo().listWithBalances(search);
  }

  async get(id: string, executor: DbExecutor = this.scope.db) {
    const s = await this.repo(executor).find(id);
    if (!s) throw new NotFoundError('Supplier');
    return s;
  }

  async create(input: SupplierValues) {
    return this.scope.db.transaction(async (tx) => {
      const row = await this.repo(tx).insert(input);
      await audit(tx, this.scope, { action: 'supplier.created', entityType: 'supplier', entityId: row.id, summary: `Supplier "${row.name}" created` });
      return row;
    });
  }

  async update(id: string, input: Partial<SupplierValues>) {
    return this.scope.db.transaction(async (tx) => {
      const before = await this.get(id, tx);
      const row = await this.repo(tx).update(id, input);
      await audit(tx, this.scope, { action: 'supplier.updated', entityType: 'supplier', entityId: id, summary: `Supplier "${row.name}" updated`, changes: diff(before, input) });
      return row;
    });
  }
}
