import { BusinessRuleError } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { applyStockMovements } from './stock-ledger';
import { StockDocumentRepository } from '../infrastructure/stock-document-repository';

/** Move stock between locations; the destination receives it at the source's average cost. */
export class TransferService {
  constructor(private readonly scope: ServiceScope) {}

  async transfer(input: { fromLocationId: string; toLocationId: string; note?: string | null; lines: { productId: string; quantity: string }[] }) {
    if (input.fromLocationId === input.toLocationId) throw new BusinessRuleError('Choose two different locations');
    const orgId = this.scope.tenant.organizationId;
    return this.scope.db.transaction(async (tx) => {
      const from = await resolveLocation(tx, orgId, input.fromLocationId);
      const to = await resolveLocation(tx, orgId, input.toLocationId);
      const transferNo = await nextDocumentNumber(tx, orgId, 'stock_transfer');
      const repo = new StockDocumentRepository(tx, orgId);
      const transfer = await repo.insertTransfer({ transferNo, fromLocationId: from.id, toLocationId: to.id, note: input.note ?? null, createdBy: this.scope.tenant.userId });
      const out = await applyStockMovements(
        tx,
        this.scope,
        input.lines.map((l) => ({
          productId: l.productId, locationId: from.id, type: 'transfer_out' as const, quantity: l.quantity, cost: { kind: 'issue' as const },
          reason: `Transfer to ${to.name}`, referenceType: 'stock_transfer', referenceId: transfer.id, referenceNo: transferNo,
        })),
      );
      if (out.some((r) => !r.tracked)) throw new BusinessRuleError('Only stock-tracked products can be transferred');
      await applyStockMovements(
        tx,
        this.scope,
        input.lines.map((l, i) => ({
          productId: l.productId, locationId: to.id, type: 'transfer_in' as const, quantity: l.quantity,
          cost: { kind: 'cost' as const, unitCost: out[i]!.unitCost },
          reason: `Transfer from ${from.name}`, referenceType: 'stock_transfer', referenceId: transfer.id, referenceNo: transferNo,
        })),
      );
      await repo.insertTransferLines(transfer.id, input.lines.map((l, i) => ({ productId: l.productId, quantity: l.quantity, unitCost: out[i]!.unitCost })));
      await audit(tx, this.scope, { action: 'stock.transfer', entityType: 'stock_transfer', entityId: transfer.id, summary: `${transferNo}: ${input.lines.length} item(s) from ${from.name} to ${to.name}` });
      return transfer;
    });
  }

  list() {
    return new StockDocumentRepository(this.scope.db, this.scope.tenant.organizationId).transfers();
  }
}
