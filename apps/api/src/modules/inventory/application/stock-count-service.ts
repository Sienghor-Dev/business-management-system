import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, abs, dec, isZero, sub, toQuantity } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { publish } from '../../../shared/events';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { applyStockMovements, type MovementRequest } from './stock-ledger';
import { StockDocumentRepository } from '../infrastructure/stock-document-repository';

/**
 * Physical stock counts. Expected quantities are snapshotted at start for
 * reference; on completion the adjustment is counted − system quantity AT
 * COMPLETION, so sales made during the count are not lost.
 */
export class StockCountService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new StockDocumentRepository(db, this.orgId);
  }

  async create(input: { locationId?: string; categoryId?: string | null; notes?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const location = await resolveLocation(tx, this.orgId, input.locationId);
      const countNo = await nextDocumentNumber(tx, this.orgId, 'stock_count');
      const repo = this.repo(tx);
      const products = await repo.countableProducts(location.id, input.categoryId ?? null);
      if (!products.length) throw new BusinessRuleError('There are no stock-tracked products to count for this selection');
      const count = await repo.insertCount({ countNo, locationId: location.id, categoryId: input.categoryId ?? null, notes: input.notes ?? null, createdBy: this.scope.tenant.userId });
      await repo.insertCountLines(count.id, products.map((p) => ({ productId: p.id, expectedQuantity: p.qty })));
      await audit(tx, this.scope, { action: 'stock_count.started', entityType: 'stock_count', entityId: count.id, summary: `${countNo} started at ${location.name} (${products.length} products)` });
      return count;
    });
  }

  async list() {
    return this.repo()
      .counts()
      .then((rows) => rows.map((r) => ({ ...r.count, locationName: r.locationName })));
  }

  async get(id: string) {
    const count = await this.repo().countDetail(id);
    if (!count) throw new NotFoundError('Stock count');
    const { lines } = count;
    return { ...count.count, locationName: count.locationName, lines: lines.map((l) => ({ ...l.line, productName: l.name, sku: l.sku, barcode: l.barcode })) };
  }

  async record(id: string, lines: { productId: string; countedQuantity: string; note?: string | null }[]) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const count = await repo.lockCount(id);
      if (!count) throw new NotFoundError('Stock count');
      if (count.status !== 'in_progress') throw new BusinessRuleError('This count is no longer in progress');
      const existing = await repo.countLines(id, lines.map((l) => l.productId));
      const byProduct = new Map(existing.map((l) => [l.productId, l]));
      for (const l of lines) {
        const row = byProduct.get(l.productId);
        if (!row) throw new BusinessRuleError('A counted product is not part of this count');
        await repo.updateCountLine(row.id, { countedQuantity: toQuantity(l.countedQuantity), note: l.note ?? null, countedBy: this.scope.tenant.userId, countedAt: new Date() });
      }
      return { recorded: lines.length };
    });
  }

  async complete(id: string) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const count = await repo.lockCount(id);
      if (!count) throw new NotFoundError('Stock count');
      if (count.status !== 'in_progress') throw new BusinessRuleError('This count is no longer in progress');
      const lines = (await repo.countLines(id)).filter((l) => l.countedQuantity !== null);
      if (!lines.length) throw new BusinessRuleError('Record at least one counted quantity before completing the count');

      // Lock and read current balances (the ledger locks again; same transaction, no deadlock).
      const current = await repo.lockQuantities(count.locationId, lines.map((l) => l.productId));
      const requests: MovementRequest[] = [];
      let adjusted = 0;
      for (const l of lines) {
        const system = current.get(l.productId) ?? '0';
        const delta = sub(l.countedQuantity!, system);
        await repo.updateCountLine(l.id, { systemQuantityAtCompletion: system, adjustmentQuantity: toQuantity(delta) });
        if (isZero(delta)) continue;
        adjusted++;
        requests.push({
          productId: l.productId,
          locationId: count.locationId,
          type: 'count_adjustment',
          direction: delta.gt(0) ? 'in' : 'out',
          quantity: abs(delta).toString(),
          cost: delta.gt(0) ? { kind: 'average' } : { kind: 'issue' },
          reason: `Stock count ${count.countNo}${l.note ? ` — ${l.note}` : ''}`,
          referenceType: 'stock_count',
          referenceId: count.id,
          referenceNo: count.countNo,
          bypassNegativeCheck: true,
        });
      }
      if (requests.length) await applyStockMovements(tx, this.scope, requests);
      await repo.updateCount(id, { status: 'completed', completedAt: new Date(), completedBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'stock_count.completed', entityType: 'stock_count', entityId: id, summary: `${count.countNo} completed: ${lines.length} counted, ${adjusted} adjusted` });
      await publish(tx, this.scope, 'stock.count_completed', { countId: id });
      return { id, counted: lines.length, adjusted, totalVariance: requests.reduce((s, r) => s.plus(r.direction === 'in' ? r.quantity : dec(r.quantity).neg()), dec(0)).toString() };
    });
  }

  async cancel(id: string) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const count = await repo.lockCount(id);
      if (!count) throw new NotFoundError('Stock count');
      if (count.status !== 'in_progress') throw new BusinessRuleError('Only counts in progress can be cancelled');
      await repo.updateCount(id, { status: 'cancelled' });
      await audit(tx, this.scope, { action: 'stock_count.cancelled', entityType: 'stock_count', entityId: id, summary: `${count.countNo} cancelled` });
      return { id };
    });
  }
}
