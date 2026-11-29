import type { DbExecutor } from '@bms/database';
import { BusinessRuleError } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { applyRevaluation } from '../domain/costing';
import { InventoryRepository } from '../infrastructure/inventory-repository';

/**
 * Re-value on-hand stock to a new unit cost (opening valuation, revaluation).
 * Quantity is unchanged; a zero-quantity 'revaluation' movement records the value change.
 */
export async function revalueStock(tx: DbExecutor, scope: ServiceScope, input: { productId: string; locationId: string; unitCost: string; reason: string; referenceType: string; referenceId: string; referenceNo?: string | null }) {
  const repo = new InventoryRepository(tx, scope.tenant.organizationId);
  const [product] = await repo.findProducts([input.productId]);
  if (!product || product.productType !== 'stock' || !product.trackInventory || product.hasVariants) throw new BusinessRuleError('Only stock-tracked products can be valued');
  const balances = await repo.lockBalances([{ productId: input.productId, locationId: input.locationId }]);
  const bal = balances.get(`${input.productId}:${input.locationId}`)!;
  const change = applyRevaluation(bal, input.unitCost);
  await repo.saveBalance({ ...bal, ...change.next });
  await repo.insertMovements([{
    organizationId: scope.tenant.organizationId, productId: input.productId, locationId: input.locationId, movementType: 'revaluation', quantity: '0',
    unitCost: change.unitCost, totalCost: change.valueChange, quantityAfter: change.next.quantity, valueAfter: change.next.totalValue,
    reason: input.reason, referenceType: input.referenceType, referenceId: input.referenceId, referenceNo: input.referenceNo ?? null, createdBy: scope.tenant.userId,
  }]);
  return { quantity: bal.quantity, valueChange: change.valueChange };
}

export async function locationsWithStock(tx: DbExecutor, organizationId: string, productId: string) {
  return new InventoryRepository(tx, organizationId).locationsWithStock(productId);
}
