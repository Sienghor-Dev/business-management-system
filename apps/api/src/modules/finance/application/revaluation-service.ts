import { neg, toBusinessDate } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { revalueStock } from '../../inventory/application/revaluation';
import { PostingService } from './posting-service';

/** Change the carrying cost of stock on hand: stock value moves and the difference is posted to inventory adjustment. */
export class RevaluationService {
  constructor(private readonly scope: ServiceScope) {}

  revalue(input: { productId: string; locationId?: string; unitCost: string; reason: string }) {
    const scope = this.scope;
    return scope.db.transaction(async (tx) => {
      const loc = await resolveLocation(tx, scope.tenant.organizationId, input.locationId);
      const ref = crypto.randomUUID();
      const r = await revalueStock(tx, scope, { productId: input.productId, locationId: loc.id, unitCost: input.unitCost, reason: input.reason, referenceType: 'revaluation', referenceId: ref });
      await new PostingService(tx, scope).post({
        date: toBusinessDate(new Date(), scope.tenant.organization.timezone), entryType: 'adjustment', description: `Inventory revaluation: ${input.reason}`, source: { type: 'revaluation', id: ref, event: 'posted' },
        lines: [{ account: { key: 'inventory' }, amount: r.valueChange }, { account: { key: 'inventory_adjustment' }, amount: neg(r.valueChange) }],
      });
      await audit(tx, scope, { action: 'inventory.revalued', entityType: 'product', entityId: input.productId, summary: `Inventory revalued to ${input.unitCost} (${r.valueChange}): ${input.reason}` });
      return r;
    });
  }
}
