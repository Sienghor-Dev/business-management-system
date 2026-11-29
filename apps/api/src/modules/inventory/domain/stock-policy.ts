import { dec, gte } from '@bms/shared';

export interface NegativeStockPolicy {
  /** Business-level setting, changeable only by users with stock.settings. */
  allowNegativeStock: boolean;
}

/** Can `requested` units be taken out of a balance of `available`? */
export function canIssue(available: string, requested: string, policy: NegativeStockPolicy): boolean {
  if (policy.allowNegativeStock) return true;
  return gte(dec(available), dec(requested));
}

export const INCREASING_TYPES = new Set(['opening', 'receipt', 'adjustment_in', 'sale_void', 'sale_return', 'transfer_in', 'purchase_receipt']);
export const DECREASING_TYPES = new Set(['issue', 'adjustment_out', 'damage', 'loss', 'sale', 'transfer_out', 'purchase_return']);
