export const MOVEMENT_LABELS: Record<string, string> = {
  opening: 'Opening stock', receipt: 'Received', issue: 'Issued', adjustment_in: 'Adjustment (+)', adjustment_out: 'Adjustment (−)',
  count_adjustment: 'Count variance', damage: 'Damaged', loss: 'Lost', sale: 'Sold', sale_void: 'Sale voided', sale_return: 'Returned',
  transfer_in: 'Transfer in', transfer_out: 'Transfer out', purchase_receipt: 'Purchase received', purchase_return: 'Returned to supplier', revaluation: 'Revaluation',
};
export const OPERATION_TYPES = [
  { value: 'receipt', label: 'Receive stock', permission: 'stock.receive', description: 'Goods arriving without a purchase bill' },
  { value: 'opening', label: 'Opening stock', permission: 'stock.receive', description: 'Stock you already had when you started' },
  { value: 'issue', label: 'Issue stock', permission: 'stock.issue', description: 'Internal use, samples, giveaways' },
  { value: 'damage', label: 'Damaged', permission: 'stock.issue', description: 'Broken or spoiled goods' },
  { value: 'loss', label: 'Lost / stolen', permission: 'stock.issue', description: 'Missing goods' },
  { value: 'adjustment', label: 'Adjustment', permission: 'stock.adjust', description: 'Correct a quantity (+ or −)' },
] as const;
