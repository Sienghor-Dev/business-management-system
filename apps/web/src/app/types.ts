/** API DTOs used by the web app (mirrors API responses). */
export interface Product {
  id: string; name: string; sku: string; barcode: string | null; description: string | null; productType: 'stock' | 'service';
  sellingPrice: string; currency: string; trackInventory: boolean; forSale?: boolean; minStock: string; status: 'active' | 'inactive';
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
  customerId?: string | null; loyaltyPointsEarned?: number; loyaltyPointsRedeemed?: number; loyaltyDiscount?: string;
  /** Made on a till without internet and sent later (Advanced POS). */
  soldOffline?: boolean; offlineRef?: string | null;
  /** Quantity of the filtered product in this sale (only when filtering by product). */
  productQuantity?: string;
}
export interface SaleLine { id: string; lineNo: number; kind?: 'item' | 'service_charge'; productId: string; productName: string; sku: string; quantity: string; unitPrice: string; discountAmount: string; taxRate: string; taxAmount: string; netAmount: string; lineTotal: string; refundedQuantity: string; costTotal?: string; promotionId?: string | null; promotionName?: string | null; promotionDiscount?: string; priceCurrency?: string | null; originalUnitPrice?: string | null;
  /** Item options (Advanced POS) as sold, and the customer's note for this item. */
  options?: SaleLineOption[]; optionsTotal?: string; note?: string | null;
  /** Recipes (Pro): ingredients the line used. */
  ingredients?: { productId: string; name: string; quantity: string; costTotal?: string }[] }
export interface SaleLineOption { optionId: string | null; groupName: string; optionName: string; priceDelta: string }
/** Item options (Advanced POS): a group of choices as managed in Products → Item options. */
export interface OptionGroup {
  id: string; name: string; minSelect: number; maxSelect: number; active: boolean; productCount: number;
  options: { id: string; groupId: string; name: string; priceDelta: string; isDefault: boolean; active: boolean; sortOrder: number; taxCodeId?: string | null }[];
}
/** What the till offers: active groups with active options, and the groups each product offers in order. */
export interface TillOptionGroup {
  id: string; name: string; minSelect: number; maxSelect: number;
  /** taxCodeId: the option taxes the item with this code; taxRate (offline catalogue): that code's rate today. */
  options: { id: string; name: string; priceDelta: string; isDefault: boolean; taxCodeId?: string | null; taxRate?: string | null }[];
}
export interface TillOptions { groups: TillOptionGroup[]; byProduct: Record<string, string[]> }
/** Tables and open bills (Advanced POS). */
export interface DiningTable {
  id: string; locationId: string; name: string; area: string; sortOrder: number; active: boolean;
  /** Floor plan: top-left cell on the area's grid (null = not placed), size in cells, shape, seats. */
  posX: number | null; posY: number | null; width: number; height: number; shape: 'square' | 'round'; seats: number | null;
}
export interface OpenBillSummary {
  id: string; tableId: string | null; tableName: string | null; name: string | null; label: string; version: number;
  total: string; itemCount: string; paidSoFar: string; openedByName: string | null; openedAt: string; updatedAt: string;
}
export interface OpenBillLine { id: string; productId: string; quantity: string; options: string[]; note: string | null; discountAmount: string; discountPercent: string | null }
export interface OpenBill {
  id: string; locationId: string; tableId: string | null; tableName: string | null; name: string | null; label: string; status: 'open' | 'paid' | 'cancelled' | 'merged';
  version: number; total: string; itemCount: string; openedAt: string; closedAt: string | null; cancelReason: string | null;
  lines: OpenBillLine[]; products: Product[]; sales: { id: string; saleNo: string; total: string; status: string; completedAt: string }[]; paidSoFar: string;
  /** Items not yet sent to the kitchen and bar printers (Advanced POS hardware). */
  unsentToKitchen?: string;
}
export interface CancelledBill {
  id: string; label: string; locationName: string; total: string; itemCount: string; openedAt: string; cancelledAt: string | null;
  cancelledByName: string | null; reason: string | null; items: { productName: string; quantity: string; note: string | null }[];
}
export interface SaleDetail extends Omit<SaleSummary, 'lineCount' | 'methods'> {
  subtotal: string; discountTotal: string; taxTotal: string; changeDue: string; note: string | null;
  /** Tip paid on top of the total (owed to staff, not revenue). */
  tipAmount?: string; voidReason: string | null; voidedAt: string | null; cashierId: string; pricesIncludeTax: boolean;
  syncedAt?: string | null; offlineFlags?: string[]; offlineChargedTotal?: string | null; offlineReviewedAt?: string | null; offlineReviewNote?: string | null;
  /** The open bill this sale paid (Advanced POS: tables), e.g. "Table 4". */
  bill?: { id: string; label: string; tableName: string | null; name: string | null } | null;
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

/** CRM (customer profiles on the Free plan; loyalty points with the CRM & Loyalty add-on). */
export interface Customer {
  id: string; code: string | null; name: string; phone: string | null; email: string | null; taxId: string | null; address: string | null;
  creditLimit: string | null; paymentTermsDays: number; active: boolean; birthday: string | null; tags: string[]; notes: string | null; loyaltyPoints: number;
  /** Joined the business's Telegram bot (Pro). */
  telegramLinked?: boolean;
}
export interface CustomerListItem {
  id: string; code: string | null; name: string; phone: string | null; email: string | null; tags: string[]; active: boolean; loyaltyPoints: number;
  visits: number; totalSpent: string; lastVisit: string | null; balanceDue: string; telegramLinked?: boolean;
}
export interface CustomerProfile {
  customer: Customer;
  groups?: { id: string; name: string }[];
  stats: { visits: number; totalSpent: string; averageBasket: string; firstVisit: string | null; lastVisit: string | null; balanceDue?: string };
  topProducts: { productId: string; name: string; quantity: string; amount: string }[];
  loyalty: { enabled: boolean; points: number; pointValue: string } | null;
}
export interface LoyaltyEntry {
  id: string; type: 'earn' | 'redeem' | 'earn_reversal' | 'redeem_reversal' | 'adjustment'; points: number; balanceAfter: number; note: string | null;
  createdAt: string; saleId: string | null; saleNo: string | null; refundNo: string | null; createdByName: string | null;
}
export interface LoyaltySettings { enabled: boolean; spendPerPoint: string; pointValue: string; minRedeemPoints: number; updatedAt: string | null }
/** What the till knows about the selected customer's points (from the sale quote). */
export interface QuoteLoyalty { balance: number; spendPerPoint: string; pointValue: string; minRedeemPoints: number; maxRedeemPoints: number; redeemPoints: number; redeemDiscount: string; pointsToEarn: number }

/** A printable receipt: the sale with the business's details and receipt texts. */
export interface ReceiptData { business: { name: string; legalName: string | null; address: string | null; phone: string | null; taxId: string | null }; header: string | null; footer: string; sale: SaleDetail; timezone: string }
/** Printers and cash drawer (Advanced POS): a kitchen or bar station and the categories it makes. */
export interface KitchenStation { id: string; name: string; categoryIds: string[]; sortOrder: number; /** Shown on a kitchen screen instead of printed. */ display?: boolean }
/** Items for a station to make (or, `void`, to stop making). */
export interface KitchenTicket {
  id: string; locationId: string; stationId: string | null; stationName: string; openOrderId: string | null; saleId: string | null; label: string; kind: 'order' | 'void';
  items: { key: string; productId: string; name: string; options: string[]; note: string | null; quantity: string }[];
  status: 'pending' | 'printed' | 'bumped'; printedAt: string | null; bumpedAt?: string | null; createdAt: string;
}

/** Recipes (Pro): an ingredient line as the API returns it. */
export interface RecipeLine { ingredientId: string; name: string; sku: string; unitCode: string | null; quantity: string; onHand: string; averageCost?: string; cost?: string }
export interface Recipe { productId: string; lines: RecipeLine[]; usedAsIngredient: boolean; cost?: string }

/** Customer groups (free with profiles). */
export interface CustomerGroup { id: string; name: string; description: string | null; memberCount: number; telegramCount: number }
/** The business's Telegram bot (Pro). */
export interface TelegramStatus { connected: boolean; username: string | null; joinLink: string | null; linkedCount: number; connectedAt?: string }
/** A Telegram message to customers, and how sending it went. */
export interface CustomerMessage {
  id: string; body: string; audience: { kind: 'all' | 'group' | 'customer'; label: string }; status: 'sending' | 'sent';
  total: number; sent: number; failed: number; createdAt: string; finishedAt: string | null;
  pending?: number; retryAfter?: number | null; failures?: { customerId: string; name: string; error: string | null }[];
}
