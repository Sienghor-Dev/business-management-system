import { add, dec, div, gt, isZero, lte, mul, round, sub, toMoney, type DecimalInput } from '@bms/shared';

export interface BalanceState {
  quantity: string;
  averageCost: string;
  totalValue: string;
}

export interface CostedChange {
  /** Signed value change (base currency, 4dp). */
  valueChange: string;
  unitCost: string;
  next: BalanceState;
}

const COST_SCALE = 8;

/**
 * Moving weighted-average costing.
 *
 * Receipt with cost c:  value' = value + q·c ; avg' = value' / qty'
 * Issue of q:           value' = value − q·avg ; avg unchanged
 * When stock is (or becomes) non-positive the average is preserved and the
 * value is reset to qty·avg so value never drifts from quantity.
 */
export function applyReceipt(state: BalanceState, quantity: DecimalInput, unitCost: DecimalInput): CostedChange {
  const qty = dec(quantity);
  const cost = dec(unitCost);
  const newQty = add(state.quantity, qty);
  const valueChange = round(mul(qty, cost), 4);
  let newValue = add(state.totalValue, valueChange);
  let avg: string;
  if (gt(newQty, 0) && gt(state.quantity, 0)) {
    avg = round(div(newValue, newQty), COST_SCALE).toFixed(COST_SCALE);
  } else if (gt(newQty, 0)) {
    // Receiving into empty or negative stock: the incoming cost becomes the average.
    avg = round(cost, COST_SCALE).toFixed(COST_SCALE);
    newValue = round(mul(newQty, avg), 4);
  } else {
    avg = state.averageCost;
    newValue = round(mul(newQty, avg), 4);
  }
  return {
    valueChange: toMoney(sub(newValue, state.totalValue)),
    unitCost: round(cost, COST_SCALE).toFixed(COST_SCALE),
    next: { quantity: newQty.toFixed(6), averageCost: avg, totalValue: toMoney(newValue) },
  };
}

/** Receipt that should not affect the average (no cost known, e.g. Free-package receiving or returns at average). */
export function applyReceiptAtAverage(state: BalanceState, quantity: DecimalInput): CostedChange {
  return applyReceipt(state, quantity, state.averageCost);
}

export function applyIssue(state: BalanceState, quantity: DecimalInput): CostedChange {
  const qty = dec(quantity);
  const newQty = sub(state.quantity, qty);
  const avg = state.averageCost;
  let newValue = round(sub(state.totalValue, mul(qty, avg)), 4);
  if (lte(newQty, 0) || newValue.lt(0)) newValue = round(mul(newQty, avg), 4);
  if (isZero(newQty)) newValue = dec(0);
  return {
    valueChange: toMoney(sub(newValue, state.totalValue)),
    unitCost: avg,
    next: { quantity: newQty.toFixed(6), averageCost: avg, totalValue: toMoney(newValue) },
  };
}

/** Revalue on-hand stock to a new unit cost (opening valuation / revaluation). Quantity unchanged. */
export function applyRevaluation(state: BalanceState, unitCost: DecimalInput): CostedChange {
  const avg = round(unitCost, COST_SCALE).toFixed(COST_SCALE);
  const newValue = round(mul(state.quantity, avg), 4);
  return {
    valueChange: toMoney(sub(newValue, state.totalValue)),
    unitCost: avg,
    next: { quantity: state.quantity, averageCost: avg, totalValue: toMoney(newValue) },
  };
}

/**
 * Inventory costing policies, selected per business (finance settings).
 * Moving weighted average is the only implemented method; a new method (e.g.
 * FIFO with cost layers) is added by implementing this interface and
 * registering it here — the stock ledger only talks to the policy.
 */
export type CostingMethod = 'weighted_average';

export interface CostingPolicy {
  method: CostingMethod;
  label: string;
  description: string;
  /** Incoming stock at a known unit cost. */
  receipt(state: BalanceState, quantity: DecimalInput, unitCost: DecimalInput): CostedChange;
  /** Incoming stock valued at the current cost (returns, voids, unknown cost). */
  receiptAtCurrentCost(state: BalanceState, quantity: DecimalInput): CostedChange;
  /** Outgoing stock. */
  issue(state: BalanceState, quantity: DecimalInput): CostedChange;
}

export const COSTING_POLICIES: Record<CostingMethod, CostingPolicy> = {
  weighted_average: {
    method: 'weighted_average',
    label: 'Moving weighted average',
    description: 'Each receipt re-averages the unit cost; issues leave at the current average.',
    receipt: applyReceipt,
    receiptAtCurrentCost: applyReceiptAtAverage,
    issue: applyIssue,
  },
};

export const costingPolicy = (method: string | null | undefined): CostingPolicy => COSTING_POLICIES[(method ?? 'weighted_average') as CostingMethod] ?? COSTING_POLICIES.weighted_average;
