import type { Component } from 'vue';
import {
  BarChart3, Boxes, ClipboardCheck, CreditCard, FileClock, LayoutDashboard, Package, Receipt, Settings, ShoppingCart,
  Tags, Truck, Users, Wallet, Landmark, BookOpen, Calculator, ArrowLeftRight, Building2, FileSpreadsheet, Percent,
  BadgeDollarSign, BadgePercent, CloudOff, ListChecks, Lock, Scale, UserCog, ScrollText, Store, Utensils, Printer, ChefHat, Tag,
} from 'lucide-vue-next';
import type { NavSection } from '@bms/ui';

export interface NavDefinition {
  label: string;
  to: string;
  icon: Component;
  /** Any of these permissions shows the item. */
  permissions: string[];
  /** Feature entitlement that unlocks the item; locked items link to an upgrade page. */
  feature?: string;
  /** Hide the item instead of showing it locked (screens that mean nothing without the feature). */
  hideWhenLocked?: boolean;
  /** The business can't turn it off in Settings → Menu (Settings itself, so the menu can always be restored). */
  alwaysShown?: boolean;
  exact?: boolean;
}

/** Navigation is derived from the module catalog + entitlements — never hardcoded per plan. */
export const NAVIGATION: { label?: string; items: NavDefinition[] }[] = [
  { items: [{ label: 'Dashboard', to: '/', icon: LayoutDashboard, permissions: ['dashboard.view'], exact: true }] },
  {
    label: 'Sell',
    items: [
      { label: 'Point of sale', to: '/pos', icon: ShoppingCart, permissions: ['sales.create'], feature: 'sales.pos' },
      { label: 'Sales history', to: '/sales', icon: Receipt, permissions: ['sales.view', 'sales.view_all'], feature: 'sales.pos' },
      { label: 'Promotions', to: '/promotions', icon: BadgePercent, permissions: ['promotions.view', 'promotions.manage'], feature: 'sales.pos' },
      { label: 'Tables', to: '/tables', icon: Utensils, permissions: ['tables.manage'], feature: 'pos_advanced.tables' },
      { label: 'Printers', to: '/printers', icon: Printer, permissions: ['sales.create', 'printers.manage'], feature: 'pos_advanced.hardware' },
      { label: 'Kitchen screen', to: '/kitchen', icon: ChefHat, permissions: ['kitchen.display'], feature: 'pos_advanced.hardware', hideWhenLocked: true },
      { label: 'Customers', to: '/customers', icon: Users, permissions: ['customers.view'], feature: 'crm.customers' },
      { label: 'Offline review', to: '/sales/offline-review', icon: CloudOff, permissions: ['sales.offline_review'], feature: 'pos_advanced.offline', hideWhenLocked: true },
    ],
  },
  {
    label: 'Stock',
    items: [
      { label: 'Products', to: '/products', icon: Package, permissions: ['products.view'], feature: 'inventory.products' },
      { label: 'Categories', to: '/categories', icon: Tags, permissions: ['products.view'], feature: 'inventory.products' },
      { label: 'Item options', to: '/item-options', icon: ListChecks, permissions: ['options.manage'], feature: 'pos_advanced.options' },
      { label: 'Labels', to: '/labels', icon: Tag, permissions: ['products.view'], feature: 'pos_advanced.hardware', hideWhenLocked: true },
      { label: 'Inventory', to: '/inventory', icon: Boxes, permissions: ['stock.view'], feature: 'inventory.stock' },
      { label: 'Stock counts', to: '/inventory/counts', icon: ClipboardCheck, permissions: ['stock.count', 'stock.count.approve'], feature: 'inventory.counts' },
      { label: 'Transfers', to: '/inventory/transfers', icon: ArrowLeftRight, permissions: ['stock.transfer'], feature: 'inventory.transfers' },
    ],
  },
  {
    label: 'Finance',
    items: [
      { label: 'Purchases', to: '/finance/purchases', icon: Truck, permissions: ['purchases.view', 'suppliers.view'], feature: 'finance.purchasing' },
      { label: 'Expenses', to: '/finance/expenses', icon: Wallet, permissions: ['expenses.view'], feature: 'finance.expenses' },
      { label: 'Cash & bank', to: '/finance/cash', icon: Landmark, permissions: ['cash.view'], feature: 'finance.cash_bank' },
      { label: 'Cash register', to: '/finance/cash-sessions', icon: CreditCard, permissions: ['cash_sessions.operate', 'cash_sessions.approve'], feature: 'finance.cash_closing' },
      { label: 'Chart of accounts', to: '/finance/accounts', icon: BookOpen, permissions: ['accounts.view'], feature: 'finance.ledger' },
      { label: 'Journal & ledger', to: '/finance/journals', icon: ScrollText, permissions: ['accounts.view'], feature: 'finance.ledger' },
      { label: 'Opening & closing', to: '/finance/closing', icon: Lock, permissions: ['opening_balances.manage', 'periods.close'], feature: 'finance.closing' },
      { label: 'Tax', to: '/finance/tax', icon: Percent, permissions: ['tax.view'], feature: 'tax.engine' },
      { label: 'Payroll', to: '/payroll', icon: BadgeDollarSign, permissions: ['payroll.view', 'employees.view'], feature: 'payroll.core' },
      { label: 'Financial reports', to: '/finance/reports', icon: Scale, permissions: ['finance_reports.view', 'tax_reports.view'], feature: 'finance.reports' },
    ],
  },
  {
    label: 'Insights',
    items: [{ label: 'Reports', to: '/reports', icon: BarChart3, permissions: ['reports.sales', 'reports.inventory'], feature: 'reports.basic' }],
  },
  {
    label: 'Manage',
    items: [
      { label: 'Users & roles', to: '/settings/users', icon: UserCog, permissions: ['users.view', 'roles.manage'] },
      { label: 'Subscription', to: '/settings/subscription', icon: Store, permissions: ['subscription.view', 'subscription.manage'] },
      { label: 'Audit log', to: '/settings/audit', icon: FileClock, permissions: ['audit.view'] },
      { label: 'Settings', to: '/settings', icon: Settings, permissions: ['settings.view', 'settings.manage'], exact: true, alwaysShown: true },
    ],
  },
];

export const PLATFORM_NAVIGATION: NavSection[] = [
  {
    label: 'Platform',
    items: [
      { label: 'Businesses', to: '/platform', icon: Building2, exact: true },
      { label: 'Plans & modules', to: '/platform/plans', icon: FileSpreadsheet },
      { label: 'Requests', to: '/platform/requests', icon: Calculator },
    ],
  },
];

/**
 * The sidebar for one user: what their permissions allow, minus what the business turned off in
 * Settings → Menu (`hidden`, by path). Turning an item off only tidies the menu: its page still opens from links.
 */
export function buildNavigation(can: (p: string[]) => boolean, feature: (f: string) => string, hidden: readonly string[] = []): NavSection[] {
  const off = new Set(hidden);
  return NAVIGATION.map((s) => ({
    label: s.label,
    items: s.items
      .filter((i) => i.alwaysShown || !off.has(i.to))
      .filter((i) => can(i.permissions) && !(i.hideWhenLocked && i.feature && feature(i.feature) === 'none'))
      .map((i) => {
        const access = i.feature ? feature(i.feature) : 'full';
        return { label: i.label, icon: i.icon, to: access === 'none' ? `/upgrade?feature=${i.feature}&from=${encodeURIComponent(i.to)}` : i.to, locked: access === 'none', exact: i.exact };
      }),
  })).filter((s) => s.items.length);
}
