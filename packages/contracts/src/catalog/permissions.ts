import type { FeatureCode } from './modules';

/**
 * Action-level permission catalog. Each permission belongs to the feature that
 * implements it; a permission is only effective when the organization is
 * entitled to that feature (enforced by the API guard, not here).
 */
export interface PermissionDefinition {
  code: string;
  feature: FeatureCode;
  group: string;
  description: string;
}

const p = (code: string, feature: FeatureCode, group: string, description: string): PermissionDefinition => ({
  code,
  feature,
  group,
  description,
});

export const PERMISSIONS = [
  // Core
  p('dashboard.view', 'core.settings', 'Dashboard', 'View the dashboard'),
  p('users.view', 'core.users', 'Users & roles', 'View users'),
  p('users.manage', 'core.users', 'Users & roles', 'Create, update, activate and deactivate users'),
  p('roles.manage', 'core.users', 'Users & roles', 'Create roles and assign permissions'),
  p('settings.view', 'core.settings', 'Settings', 'View business settings'),
  p('settings.manage', 'core.settings', 'Settings', 'Change business settings and branding'),
  p('locations.manage', 'core.settings', 'Settings', 'Create and edit locations'),
  p('audit.view', 'core.audit', 'Settings', 'View the audit log'),
  p('subscription.view', 'core.settings', 'Subscription', 'View subscription and modules'),
  p('subscription.manage', 'core.settings', 'Subscription', 'Request plan changes'),
  // Inventory
  p('products.view', 'inventory.products', 'Products', 'View products and categories'),
  p('products.create', 'inventory.products', 'Products', 'Create products'),
  p('products.edit', 'inventory.products', 'Products', 'Edit products and selling prices'),
  p('products.deactivate', 'inventory.products', 'Products', 'Deactivate and reactivate products'),
  p('products.import', 'inventory.products', 'Products', 'Import products from CSV'),
  p('categories.manage', 'inventory.products', 'Products', 'Create and edit categories and units'),
  p('stock.view', 'inventory.stock', 'Inventory', 'View stock levels and movements'),
  p('stock.receive', 'inventory.stock', 'Inventory', 'Receive stock and record initial stock'),
  p('stock.issue', 'inventory.stock', 'Inventory', 'Issue stock and record damage or loss'),
  p('stock.adjust', 'inventory.stock', 'Inventory', 'Adjust stock quantities'),
  p('stock.settings', 'inventory.stock', 'Inventory', 'Change negative stock policy'),
  p('stock.count', 'inventory.counts', 'Inventory', 'Create and record stock counts'),
  p('stock.count.approve', 'inventory.counts', 'Inventory', 'Complete stock counts and post variances'),
  p('stock.transfer', 'inventory.transfers', 'Inventory', 'Transfer stock between locations'),
  // Sales
  p('sales.view', 'sales.pos', 'Sales', 'View own sales'),
  p('sales.view_all', 'sales.pos', 'Sales', "View all cashiers' sales"),
  p('sales.create', 'sales.pos', 'Sales', 'Complete sales at the POS'),
  p('sales.discount', 'sales.pos', 'Sales', 'Apply discounts'),
  p('sales.void', 'sales.pos', 'Sales', 'Void completed sales on the same business day'),
  p('sales.offline_review', 'pos_advanced.offline', 'Sales', 'Review offline sales flagged or refused when they synced'),
  p('options.manage', 'pos_advanced.options', 'Products', 'Create item options (size, toppings) and attach them to products'),
  p('recipes.manage', 'pos_advanced.recipes', 'Products', 'Set the ingredients products and options use'),
  p('tables.manage', 'pos_advanced.tables', 'Sales', 'Set up tables and areas, and see cancelled bills'),
  p('drawer.open', 'pos_advanced.hardware', 'Sales', 'Open the cash drawer without a sale (logged with a reason)'),
  p('printers.manage', 'pos_advanced.hardware', 'Sales', 'Set up kitchen and bar stations and the categories they print'),
  p('kitchen.display', 'pos_advanced.hardware', 'Sales', 'Use the kitchen screen: see orders and mark them done'),
  p('promotions.view', 'sales.pos', 'Sales', 'View promotions'),
  p('promotions.manage', 'sales.pos', 'Sales', 'Create, change and pause automatic promotions'),
  p('sales.refund', 'sales.refunds', 'Sales', 'Process returns and refunds'),
  // Reports
  p('reports.inventory', 'reports.basic', 'Reports', 'View inventory reports'),
  p('reports.sales', 'reports.basic', 'Reports', 'View sales reports'),
  // Finance
  p('suppliers.view', 'finance.purchasing', 'Purchasing', 'View suppliers'),
  p('suppliers.manage', 'finance.purchasing', 'Purchasing', 'Create and edit suppliers'),
  p('purchases.view', 'finance.purchasing', 'Purchasing', 'View purchases'),
  p('purchases.manage', 'finance.purchasing', 'Purchasing', 'Create, post and return purchases'),
  p('purchases.pay', 'finance.purchasing', 'Purchasing', 'Record supplier payments'),
  p('costing.view', 'finance.costing', 'Purchasing', 'View purchase costs and inventory valuation'),
  p('costing.manage', 'finance.costing', 'Purchasing', 'Revalue inventory and set opening stock value'),
  p('expenses.view', 'finance.expenses', 'Expenses', 'View expenses'),
  p('expenses.manage', 'finance.expenses', 'Expenses', 'Record and edit draft expenses'),
  p('expenses.approve', 'finance.expenses', 'Expenses', 'Approve or reject expenses'),
  p('expenses.pay', 'finance.expenses', 'Expenses', 'Record expense payments'),
  p('accounts.view', 'finance.ledger', 'Accounting', 'View chart of accounts and ledger'),
  p('accounts.manage', 'finance.ledger', 'Accounting', 'Manage chart of accounts and account mappings'),
  p('journals.manage', 'finance.ledger', 'Accounting', 'Create manual journal entries'),
  p('journals.post', 'finance.ledger', 'Accounting', 'Post and reverse journal entries'),
  p('cash.view', 'finance.cash_bank', 'Cash & bank', 'View cash and bank accounts'),
  p('cash.manage', 'finance.cash_bank', 'Cash & bank', 'Record cash transactions and transfers'),
  p('cash.reconcile', 'finance.cash_bank', 'Cash & bank', 'Reconcile bank accounts'),
  p('cash_sessions.operate', 'finance.cash_closing', 'Cash & bank', 'Open and close own cash register session'),
  p('cash_sessions.approve', 'finance.cash_closing', 'Cash & bank', 'Approve cash closings and variances'),
  p('opening_balances.manage', 'finance.closing', 'Accounting', 'Enter and post opening balances'),
  p('periods.close', 'finance.closing', 'Accounting', 'Close accounting periods'),
  p('periods.reopen', 'finance.closing', 'Accounting', 'Reopen closed accounting periods'),
  p('finance_reports.view', 'finance.reports', 'Reports', 'View financial statements and reports'),
  // Customers (CRM). Credit sales and customer payments additionally need Finance (finance.receivables).
  p('customers.view', 'crm.customers', 'Customers', 'View customers and their purchase history'),
  p('customers.create', 'crm.customers', 'Customers', 'Add a customer at the till'),
  p('customers.manage', 'crm.customers', 'Customers', 'Add, edit and import customers; receive customer payments (with Finance)'),
  p('loyalty.manage', 'crm.loyalty', 'Customers', 'Set loyalty rules and adjust customer points'),
  p('customers.message', 'crm.messaging', 'Customers', "Send Telegram messages and receipts to customers, and connect the business's Telegram bot"),
  // Tax
  p('tax.view', 'tax.engine', 'Tax', 'View tax configuration'),
  p('tax.manage', 'tax.engine', 'Tax', 'Change tax codes, rates and profiles'),
  p('tax_reports.view', 'tax.reports', 'Tax', 'View tax reports'),
  // Payroll
  p('employees.view', 'payroll.core', 'Payroll', 'View employee payroll profiles'),
  p('employees.manage', 'payroll.core', 'Payroll', 'Manage employee profiles and compensation'),
  p('payroll.view', 'payroll.core', 'Payroll', 'View payroll runs and payslips'),
  p('payroll.manage', 'payroll.core', 'Payroll', 'Create and calculate payroll runs'),
  p('payroll.approve', 'payroll.core', 'Payroll', 'Approve payroll runs'),
  p('payroll.pay', 'payroll.core', 'Payroll', 'Record salary payments'),
  // Multi-location
  p('locations.multi', 'multi_location.locations', 'Settings', 'Operate additional locations'),
] as const satisfies readonly PermissionDefinition[];

export type PermissionCode = (typeof PERMISSIONS)[number]['code'];
export const ALL_PERMISSION_CODES = PERMISSIONS.map((x) => x.code) as PermissionCode[];

export interface RoleTemplate {
  key: string;
  name: string;
  description: string;
  /** Role templates tied to a module are installed when that module becomes available. */
  module?: string;
  owner?: boolean;
  permissions: PermissionCode[] | 'all';
}

const view = ALL_PERMISSION_CODES.filter((c) => c.endsWith('.view') || c.startsWith('reports.'));

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    key: 'owner',
    name: 'Business Owner',
    description: 'Full access including subscription and ownership.',
    owner: true,
    permissions: 'all',
  },
  {
    key: 'admin',
    name: 'Administrator',
    description: 'Full access to all operations and settings except subscription management.',
    permissions: ALL_PERMISSION_CODES.filter((c) => c !== 'subscription.manage'),
  },
  {
    key: 'manager',
    name: 'Manager',
    description: 'Runs daily operations: products, stock, sales, approvals and reports.',
    permissions: [
      'dashboard.view', 'users.view', 'settings.view', 'subscription.view', 'audit.view',
      'products.view', 'products.create', 'products.edit', 'products.deactivate', 'products.import', 'categories.manage',
      'stock.view', 'stock.receive', 'stock.issue', 'stock.adjust', 'stock.count', 'stock.count.approve', 'stock.transfer',
      'sales.view', 'sales.view_all', 'sales.create', 'sales.discount', 'sales.void', 'sales.refund', 'sales.offline_review', 'options.manage', 'recipes.manage', 'tables.manage', 'drawer.open', 'printers.manage', 'kitchen.display', 'promotions.view', 'promotions.manage',
      'reports.inventory', 'reports.sales',
      'suppliers.view', 'purchases.view', 'expenses.view', 'expenses.approve', 'cash.view',
      'cash_sessions.operate', 'cash_sessions.approve', 'customers.view', 'customers.create', 'customers.manage', 'loyalty.manage', 'customers.message', 'finance_reports.view',
    ],
  },
  {
    key: 'inventory_staff',
    name: 'Inventory Staff',
    description: 'Maintains products and performs stock receiving, issuing and counting.',
    permissions: ['dashboard.view', 'products.view', 'products.create', 'products.edit', 'stock.view', 'stock.receive', 'stock.issue', 'stock.count', 'reports.inventory'],
  },
  {
    key: 'cashier',
    name: 'Cashier',
    description: 'Completes sales and operates the cash register.',
    permissions: ['dashboard.view', 'products.view', 'stock.view', 'sales.view', 'sales.create', 'cash_sessions.operate', 'customers.view', 'customers.create', 'drawer.open', 'kitchen.display'],
  },
  {
    key: 'viewer',
    name: 'Viewer',
    description: 'Read-only access to operational data and reports.',
    permissions: view,
  },
  {
    key: 'accountant',
    name: 'Accountant',
    description: 'Manages bookkeeping, tax, closing and financial reports.',
    module: 'finance',
    permissions: [
      'dashboard.view', 'products.view', 'stock.view', 'sales.view', 'sales.view_all', 'reports.inventory', 'reports.sales',
      'suppliers.view', 'suppliers.manage', 'purchases.view', 'purchases.manage', 'purchases.pay', 'costing.view', 'costing.manage',
      'expenses.view', 'expenses.manage', 'expenses.approve', 'expenses.pay',
      'accounts.view', 'accounts.manage', 'journals.manage', 'journals.post',
      'cash.view', 'cash.manage', 'cash.reconcile', 'cash_sessions.approve', 'customers.view', 'customers.manage',
      'opening_balances.manage', 'periods.close', 'finance_reports.view', 'tax.view', 'tax.manage', 'tax_reports.view',
    ],
  },
  {
    key: 'payroll_officer',
    name: 'Payroll Officer',
    description: 'Maintains employee payroll profiles and prepares payroll.',
    module: 'payroll',
    permissions: ['dashboard.view', 'employees.view', 'employees.manage', 'payroll.view', 'payroll.manage'],
  },
];
