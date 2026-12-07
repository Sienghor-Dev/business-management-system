/** API DTOs used by the web app (mirrors API responses). */
export interface Product {
  id: string; name: string; sku: string; barcode: string | null; description: string | null; productType: 'stock' | 'service';
  sellingPrice: string; currency: string; trackInventory: boolean; minStock: string; status: 'active' | 'inactive';
  parentId: string | null; hasVariants: boolean; variantAttributes: Record<string, string> | null;
  categoryId: string | null; categoryName?: string | null; unitId: string | null; unitCode?: string | null; taxCodeId: string | null;
  onHand?: string; stockValue?: string; lastPurchaseCost?: string | null;
}
export interface ProductDetail extends Product {
  balances: { locationId: string; locationName: string; quantity: string; averageCost?: string; totalValue?: string }[];
  variants: Product[];
}
export interface Category { id: string; name: string; parentId: string | null; description: string | null; active: boolean; productCount: number }
export interface Unit { id: string; code: string; name: string; allowFraction: boolean }
export interface Location { id: string; name: string; code: string; type: 'store' | 'warehouse'; address: string | null; isDefault: boolean; active: boolean }
export interface Movement {
  id: string; type: string; quantity: string; quantityAfter: string; unitCost?: string; totalCost?: string; reason: string;
  referenceType: string; referenceId: string | null; referenceNo: string | null; occurredAt: string; productId: string; productName: string; sku: string; locationName: string; userName: string | null;
}
export interface SaleSummary {
  id: string; saleNo: string; status: 'completed' | 'voided'; currency: string; total: string; amountPaid: string; refundedTotal: string; balanceDue: string;
  customerName: string | null; businessDate: string; completedAt: string; cashierName: string; locationName: string; lineCount: number; methods: string[];
  /** Quantity of the filtered product in this sale (only when filtering by product). */
  productQuantity?: string;
}
export interface SaleLine { id: string; lineNo: number; productId: string; productName: string; sku: string; quantity: string; unitPrice: string; discountAmount: string; taxRate: string; taxAmount: string; netAmount: string; lineTotal: string; refundedQuantity: string; costTotal?: string; promotionId?: string | null; promotionName?: string | null; promotionDiscount?: string; priceCurrency?: string | null; originalUnitPrice?: string | null }
export interface SaleDetail extends Omit<SaleSummary, 'lineCount' | 'methods'> {
  subtotal: string; discountTotal: string; taxTotal: string; changeDue: string; note: string | null; voidReason: string | null; voidedAt: string | null; cashierId: string; pricesIncludeTax: boolean;
  lines: SaleLine[];
  payments: { id: string; method: string; currency: string; amount: string; exchangeRate: string; amountApplied: string; reference: string | null }[];
  /** Change handed back per currency (e.g. $4 + 1,800 ៛); `changeRounding` = change due − handed back. */
  change: { id: string; currency: string; amount: string; exchangeRate: string; amountBase: string }[];
  changeRounding: string;
  /** The other cash currency and its rate at the sale (units of sale currency per 1 unit), and the total in it. */
  secondCurrency: string | null; secondRate: string | null; totalInSecond: string | null;
  /** `receivableCredit`: part of the refund credited against the open balance due (not paid out). */
  refunds: { id: string; refundNo: string; reason: string; total: string; receivableCredit: string; restock: boolean; method: string; createdAt: string }[];
}
export interface Member { id: string; userId: string; name: string; email: string; status: 'active' | 'inactive'; isOwner: boolean; mustChangePassword: boolean; lastActiveAt: string | null; roles: { id: string; name: string }[] }
export interface Role { id: string; name: string; description: string | null; templateKey: string | null; isSystem: boolean; isOwner: boolean; permissions: string[]; memberCount: number }
export interface Permission { code: string; feature: string; group: string; description: string }
