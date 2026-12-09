/**
 * Module & feature catalog.
 *
 * The catalog declares what the codebase implements. WHICH plans grant which
 * features, prices, trial lengths and usage limits are data managed by
 * platform administrators (tables: plans, plan_features, plan_limits, plan_prices).
 * Seeds only provide the initial configuration.
 */
export type ModuleStatus = 'available' | 'coming_soon';

export interface ModuleDefinition {
  code: string;
  name: string;
  description: string;
  status: ModuleStatus;
  /** Core modules cannot be removed from any organization. */
  core?: boolean;
  features: FeatureDefinition[];
}

export interface FeatureDefinition {
  code: string;
  name: string;
  description: string;
}

export const MODULES = [
  {
    code: 'core',
    name: 'Platform Core',
    description: 'Business profile, users, roles, settings and audit history.',
    status: 'available',
    core: true,
    features: [
      { code: 'core.users', name: 'Users & roles', description: 'Manage team members, roles and permissions.' },
      { code: 'core.settings', name: 'Business settings', description: 'Business profile, branding and preferences.' },
      { code: 'core.audit', name: 'Audit log', description: 'Activity history for the business.' },
    ],
  },
  {
    code: 'inventory',
    name: 'Stock Management',
    description: 'Products, categories, stock movements, counts and transfers.',
    status: 'available',
    features: [
      { code: 'inventory.products', name: 'Products & categories', description: 'Product catalog with variants and CSV import.' },
      { code: 'inventory.stock', name: 'Stock operations', description: 'Receive, issue, adjust and track stock movements.' },
      { code: 'inventory.counts', name: 'Stock counts', description: 'Physical stock counting with variance adjustments.' },
      { code: 'inventory.transfers', name: 'Stock transfers', description: 'Move stock between locations.' },
    ],
  },
  {
    code: 'sales',
    name: 'Basic Sales',
    description: 'Point of sale, receipts, voids and refunds.',
    status: 'available',
    features: [
      { code: 'sales.pos', name: 'Point of sale', description: 'Ring up sales and print receipts.' },
      { code: 'sales.refunds', name: 'Returns & refunds', description: 'Refund and restock returned items.' },
    ],
  },
  {
    code: 'reports',
    name: 'Basic Reports',
    description: 'Inventory and sales reports with CSV export.',
    status: 'available',
    features: [{ code: 'reports.basic', name: 'Operational reports', description: 'Stock, low-stock and sales reports.' }],
  },
  {
    code: 'finance',
    name: 'Finance & Accounting',
    description: 'Double-entry accounting, purchasing, costing, expenses, cash & bank, closing and financial statements.',
    status: 'available',
    features: [
      { code: 'finance.purchasing', name: 'Suppliers & purchasing', description: 'Suppliers, purchase bills, receipts, returns and payments.' },
      { code: 'finance.costing', name: 'Inventory costing', description: 'Moving weighted-average cost, valuation and COGS.' },
      { code: 'finance.expenses', name: 'Expenses', description: 'Expense recording, approval, payments and recurring expenses.' },
      { code: 'finance.ledger', name: 'General ledger', description: 'Chart of accounts, journals, trial balance.' },
      { code: 'finance.cash_bank', name: 'Cash & bank', description: 'Cash/bank accounts, transfers and reconciliation.' },
      { code: 'finance.cash_closing', name: 'Daily cash closing', description: 'Cash register sessions and variance control.' },
      { code: 'finance.closing', name: 'Opening balances & period closing', description: 'Opening balances, period lock and reopen.' },
      { code: 'finance.receivables', name: 'Customers & receivables', description: 'Credit sales, customer payments and AR aging.' },
      { code: 'finance.reports', name: 'Financial reports', description: 'P&L, balance sheet, cash flow and more.' },
    ],
  },
  {
    code: 'tax',
    name: 'Tax Management',
    description: 'Configurable VAT, withholding tax and tax reporting (Cambodia defaults).',
    status: 'available',
    features: [
      { code: 'tax.engine', name: 'Tax engine', description: 'Tax codes, effective-dated rates and tax profiles.' },
      { code: 'tax.reports', name: 'Tax reports', description: 'Input/output VAT and withholding summaries.' },
    ],
  },
  {
    code: 'payroll',
    name: 'Payroll',
    description: 'Employee payroll profiles, salary tax, payslips and payroll accounting.',
    status: 'available',
    features: [{ code: 'payroll.core', name: 'Payroll processing', description: 'Payroll runs, approval, payslips and payment.' }],
  },
  {
    code: 'pos_advanced',
    name: 'Advanced POS',
    description: 'Offline selling, item options, recipes, tables with open bills, and receipt, kitchen and drawer hardware.',
    status: 'available',
    features: [
      { code: 'pos_advanced.offline', name: 'Offline selling', description: 'Keep selling when the internet drops: sales, voids, refunds, new customers, pay later and points sync when it returns.' },
      { code: 'pos_advanced.options', name: 'Item options', description: 'Size, sugar level, toppings and other choices with their own prices, promotions and tax, plus a note per item.' },
      { code: 'pos_advanced.tables', name: 'Tables and open bills', description: 'Tables on a floor plan, open bills shared across devices, merge and split bills, service charge and tips.' },
      { code: 'pos_advanced.hardware', name: 'Printers and devices', description: 'Print receipts and labels, open the cash drawer, send orders to kitchen printers or kitchen screens, show the sale on a customer screen and weigh on a scale.' },
      { code: 'pos_advanced.recipes', name: 'Recipes and ingredients', description: 'Products made to order use up their ingredients, and options can add or swap ingredients.' },
    ],
  },
  {
    code: 'crm',
    name: 'CRM & Customers',
    description: 'Customer profiles and groups, purchase history, loyalty points and Telegram messages.',
    status: 'available',
    features: [
      { code: 'crm.customers', name: 'Customer profiles', description: 'Customer profiles, purchase history and finding customers at the till.' },
      { code: 'crm.loyalty', name: 'Loyalty points', description: 'Customers earn points on purchases and redeem them at the till.' },
      { code: 'crm.groups', name: 'Customer groups', description: 'Named lists of customers such as VIP or Wholesale, to find them and message them together.' },
      { code: 'crm.messaging', name: 'Telegram messages', description: "Customers join the business's Telegram bot; send them news, offers and receipts, to everyone or a group." },
    ],
  },
  {
    code: 'procurement',
    name: 'Supplier & Procurement',
    description: 'Purchase requests, approvals, purchase orders and supplier scorecards.',
    status: 'coming_soon',
    features: [],
  },
  {
    code: 'multi_location',
    name: 'Multi-warehouse & Branches',
    description: 'Unlimited locations, branch reporting and inter-branch transfers.',
    status: 'available',
    features: [{ code: 'multi_location.locations', name: 'Multiple locations', description: 'Run more than one store or warehouse.' }],
  },
  { code: 'hr', name: 'HR & Attendance', description: 'Attendance, leave and employee lifecycle.', status: 'coming_soon', features: [] },
  { code: 'analytics', name: 'Business Intelligence', description: 'Advanced analytics and forecasting.', status: 'coming_soon', features: [] },
] as const satisfies readonly ModuleDefinition[];

export type ModuleCode = (typeof MODULES)[number]['code'];
export type FeatureCode = (typeof MODULES)[number]['features'][number]['code'];

export const ALL_FEATURE_CODES: FeatureCode[] = MODULES.flatMap((m) => m.features.map((f) => f.code as FeatureCode));

export function moduleOfFeature(feature: string): ModuleCode | undefined {
  return MODULES.find((m) => (m.features as readonly FeatureDefinition[]).some((f) => f.code === feature))?.code;
}

/** Usage limit keys that plans can configure. `null` = unlimited. */
export const LIMIT_KEYS = {
  'users.max': 'Maximum active users',
  'products.max': 'Maximum products',
  'locations.max': 'Maximum locations',
} as const;
export type LimitKey = keyof typeof LIMIT_KEYS;

/** Access level an organization has to a feature. */
export type AccessLevel = 'full' | 'read_only' | 'none';
