import { BusinessRuleError, InsufficientStockError, NotFoundError, dec, gt, lte, neg, normalize, toQuantity } from '@bms/shared';
import type { DbExecutor } from '@bms/database';
import type { ServiceScope } from '../../../shared/context';
import { costingPolicy, type BalanceState } from '../domain/costing';
import { canIssue, DECREASING_TYPES, INCREASING_TYPES } from '../domain/stock-policy';
import { InventoryRepository, type MovementTypeDb } from '../infrastructure/inventory-repository';

export type CostBasis =
  /** Incoming stock with a known unit cost (base currency): updates the moving average. */
  | { kind: 'cost'; unitCost: string }
  /** Incoming stock valued at the current average (unknown cost, returns, voids). */
  | { kind: 'average' }
  /** Outgoing stock valued at the current average. */
  | { kind: 'issue' };

export interface MovementRequest {
  productId: string;
  locationId: string;
  type: MovementTypeDb;
  /** Positive magnitude; direction comes from `type`. */
  quantity: string;
  cost?: CostBasis;
  reason: string;
  referenceType: string;
  referenceId?: string | null;
  referenceNo?: string | null;
  occurredAt?: Date;
  /** Required for types without an inherent direction (count_adjustment). */
  direction?: 'in' | 'out';
  /** Skip the negative-stock check (count adjustments set stock to a counted, non-negative figure). */
  bypassNegativeCheck?: boolean;
}

export interface MovementResult {
  productId: string;
  locationId: string;
  /** Signed quantity applied (0 when the product is not stock-tracked). */
  quantity: string;
  unitCost: string;
  /** Signed value change in base currency. */
  valueChange: string;
  tracked: boolean;
  quantityAfter: string;
}

/**
 * The single entry point for changing inventory. Must be called inside the
 * business transaction that owns the movement (sale, purchase, count …) so
 * the stock ledger, balances and the document commit or roll back together.
 */
export async function applyStockMovements(tx: DbExecutor, scope: ServiceScope, requests: MovementRequest[]): Promise<MovementResult[]> {
  const orgId = scope.tenant.organizationId;
  const repo = new InventoryRepository(tx, orgId);
  for (const r of requests) {
    if (!gt(r.quantity, 0)) throw new BusinessRuleError('Movement quantities must be greater than zero');
  }

  const products = new Map((await repo.findProducts([...new Set(requests.map((r) => r.productId))])).map((p) => [p.id, p]));
  const locations = new Map((await repo.findLocations([...new Set(requests.map((r) => r.locationId))])).map((l) => [l.id, l]));
  for (const r of requests) {
    const p = products.get(r.productId);
    if (!p) throw new NotFoundError('Product');
    if (p.hasVariants) throw new BusinessRuleError(`"${p.name}" has variants — stock is kept per variant`);
    const l = locations.get(r.locationId);
    if (!l) throw new NotFoundError('Location');
    if (!l.active) throw new BusinessRuleError(`Location "${l.name}" is inactive`);
  }

  const tracked = requests.filter((r) => {
    const p = products.get(r.productId)!;
    return p.productType === 'stock' && p.trackInventory;
  });
  const balances = await repo.lockBalances(tracked.map((r) => ({ productId: r.productId, locationId: r.locationId })));
  const allowNegative = await repo.allowNegativeStock();
  const policy = costingPolicy(await repo.costingMethod());
  const before = new Map([...balances].map(([k, v]) => [k, v.quantity]));

  const results: MovementResult[] = [];
  const movementRows = [];
  for (const r of requests) {
    const p = products.get(r.productId)!;
    if (!(p.productType === 'stock' && p.trackInventory)) {
      results.push({ productId: r.productId, locationId: r.locationId, quantity: '0', unitCost: '0', valueChange: '0', tracked: false, quantityAfter: '0' });
      continue;
    }
    const key = `${r.productId}:${r.locationId}`;
    const bal = balances.get(key)!;
    const state: BalanceState = { quantity: bal.quantity, averageCost: bal.averageCost, totalValue: bal.totalValue };
    const decreasing = r.direction ? r.direction === 'out' : DECREASING_TYPES.has(r.type);
    if (!r.direction && !decreasing && !INCREASING_TYPES.has(r.type)) throw new BusinessRuleError(`Movement type ${r.type} requires a direction`);
    if (decreasing && !r.bypassNegativeCheck && !canIssue(state.quantity, r.quantity, { allowNegativeStock: allowNegative })) {
      throw new InsufficientStockError({ productId: p.id, productName: p.name, available: normalize(state.quantity), requested: normalize(r.quantity) });
    }
    const change = decreasing
      ? policy.issue(state, r.quantity)
      : r.cost?.kind === 'cost'
        ? policy.receipt(state, r.quantity, r.cost.unitCost)
        : policy.receiptAtCurrentCost(state, r.quantity);
    balances.set(key, { ...bal, ...change.next });
    const signedQty = decreasing ? toQuantity(neg(r.quantity)) : toQuantity(r.quantity);
    movementRows.push({
      organizationId: orgId,
      productId: r.productId,
      locationId: r.locationId,
      movementType: r.type,
      quantity: signedQty,
      unitCost: change.unitCost,
      totalCost: change.valueChange,
      quantityAfter: change.next.quantity,
      valueAfter: change.next.totalValue,
      reason: r.reason,
      referenceType: r.referenceType,
      referenceId: r.referenceId ?? null,
      referenceNo: r.referenceNo ?? null,
      createdBy: scope.tenant.userId,
      occurredAt: r.occurredAt ?? new Date(),
    });
    results.push({ productId: r.productId, locationId: r.locationId, quantity: signedQty, unitCost: change.unitCost, valueChange: change.valueChange, tracked: true, quantityAfter: change.next.quantity });
  }

  for (const b of balances.values()) await repo.saveBalance(b);
  await repo.insertMovements(movementRows);

  // Low-stock alerts when a balance crosses its minimum.
  if (await repo.lowStockNotificationsEnabled()) {
    for (const [key, b] of balances) {
      const p = products.get(b.productId)!;
      const min = dec(p.minStock);
      if (min.gt(0) && lte(b.quantity, min) && gt(before.get(key) ?? '0', min)) {
        await repo.notifyLowStock(p, b.quantity, p.minStock);
      }
    }
  }
  return results;
}
