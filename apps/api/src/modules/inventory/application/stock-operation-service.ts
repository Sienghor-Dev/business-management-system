import type { DbExecutor } from '@bms/database';
import type { StockOperationInput } from '@bms/contracts';
import { BusinessRuleError, FeatureLockedError, ForbiddenError, dec, isZero, normalize } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { publish } from '../../../shared/events';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { applyStockMovements, type MovementRequest } from './stock-ledger';
import type { MovementTypeDb } from '../infrastructure/inventory-repository';
import { StockDocumentRepository } from '../infrastructure/stock-document-repository';

const PERMISSION_FOR = {
  opening: 'stock.receive',
  receipt: 'stock.receive',
  issue: 'stock.issue',
  damage: 'stock.issue',
  loss: 'stock.issue',
  adjustment: 'stock.adjust',
} as const;

export class StockOperationService {
  constructor(private readonly scope: ServiceScope) {}

  async post(input: StockOperationInput) {
    return this.scope.db.transaction((tx) => this.postInTransaction(tx, input));
  }

  /** Post a manual stock operation inside an existing transaction (used by product creation). */
  async postInTransaction(tx: DbExecutor, input: StockOperationInput) {
    const t = this.scope.tenant;
    const permission = PERMISSION_FOR[input.type];
    if (!can(t, permission)) throw new ForbiddenError(`Recording a stock ${input.type} requires the "${permission}" permission`);
    const withCost = input.lines.some((l) => l.unitCost !== undefined);
    if (withCost) {
      if (!['opening', 'receipt'].includes(input.type)) throw new BusinessRuleError('Unit costs can only be recorded on opening stock and receipts');
      if (!hasFeature(t, 'finance.costing')) throw new FeatureLockedError('Inventory costing');
      if (!can(t, 'costing.manage')) throw new ForbiddenError('Recording stock costs requires the "costing.manage" permission');
    }
    const location = await resolveLocation(tx, t.organizationId, input.locationId);
    const operationNo = await nextDocumentNumber(tx, t.organizationId, 'stock_operation');
    const occurredAt = input.occurredAt ? new Date(input.occurredAt) : new Date();
    if (occurredAt.getTime() > Date.now() + 5 * 60000) throw new BusinessRuleError('Stock movements cannot be dated in the future');
    const op = await new StockDocumentRepository(tx, t.organizationId).insertOperation({
        operationNo,
        operationType: input.type,
        locationId: location.id,
        reason: input.reason,
        reference: input.reference ?? null,
        createdBy: t.userId,
        occurredAt,
      });

    const requests: MovementRequest[] = input.lines.map((line) => {
      const qty = dec(line.quantity);
      if (isZero(qty)) throw new BusinessRuleError('Quantities must not be zero');
      let type: MovementTypeDb;
      if (input.type === 'adjustment') type = qty.gt(0) ? 'adjustment_in' : 'adjustment_out';
      else {
        if (qty.lt(0)) throw new BusinessRuleError(`Use a positive quantity for stock ${input.type}`);
        type = input.type;
      }
      return {
        productId: line.productId,
        locationId: location.id,
        type,
        quantity: qty.abs().toString(),
        cost: line.unitCost !== undefined ? { kind: 'cost', unitCost: line.unitCost } : type.endsWith('_out') || ['issue', 'damage', 'loss'].includes(type) ? { kind: 'issue' } : { kind: 'average' },
        reason: line.note ? `${input.reason} — ${line.note}` : input.reason,
        referenceType: 'stock_operation',
        referenceId: op.id,
        referenceNo: operationNo,
        occurredAt,
      };
    });
    const results = await applyStockMovements(tx, this.scope, requests);
    const untracked = results.filter((r) => !r.tracked);
    if (untracked.length) throw new BusinessRuleError('Stock cannot be recorded for services or products without inventory tracking');

    await audit(tx, this.scope, {
      action: `stock.${input.type}`,
      entityType: 'stock_operation',
      entityId: op.id,
      summary: `${operationNo}: ${input.type} of ${requests.length} item(s) at ${location.name} — ${input.reason}`,
      changes: { lines: input.lines.map((l, i) => ({ productId: l.productId, quantity: normalize(l.quantity), after: normalize(results[i]!.quantityAfter) })) },
    });
    await publish(tx, this.scope, 'stock.operation_posted', { operationId: op.id, operationType: input.type });
    return { ...op, lines: results };
  }

  async get(id: string) {
    return new StockDocumentRepository(this.scope.db, this.scope.tenant.organizationId).findOperation(id);
  }
}
