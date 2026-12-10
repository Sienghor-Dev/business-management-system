import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { useSession } from '@/app/session';

declare module 'vue-router' {
  interface RouteMeta {
    public?: boolean;
    /** Anyone can open it, signed in or not (About, Privacy). */
    open?: boolean;
    layout?: 'auth' | 'app' | 'platform' | 'bare';
    permission?: string[];
    feature?: string;
    title?: string;
    /** Allowed before onboarding / password change. */
    allowIncomplete?: boolean;
  }
}

const routes: RouteRecordRaw[] = [
  { path: '/about', component: () => import('@/modules/public/AboutView.vue'), meta: { open: true, layout: 'bare', title: 'About' } },
  { path: '/privacy', component: () => import('@/modules/public/PrivacyView.vue'), meta: { open: true, layout: 'bare', title: 'Privacy policy' } },
  { path: '/login', component: () => import('@/modules/auth/LoginView.vue'), meta: { public: true, layout: 'auth', title: 'Sign in' } },
  { path: '/register', component: () => import('@/modules/auth/RegisterView.vue'), meta: { public: true, layout: 'auth', title: 'Create your business' } },
  { path: '/forgot-password', component: () => import('@/modules/auth/ForgotPasswordView.vue'), meta: { public: true, layout: 'auth', title: 'Reset password' } },
  { path: '/reset-password', component: () => import('@/modules/auth/ResetPasswordView.vue'), meta: { public: true, layout: 'auth', title: 'Choose a password' } },
  { path: '/select-business', component: () => import('@/modules/auth/SelectBusinessView.vue'), meta: { layout: 'auth', title: 'Choose a business', allowIncomplete: true } },
  { path: '/change-password', component: () => import('@/modules/auth/ChangePasswordView.vue'), meta: { layout: 'auth', title: 'Change password', allowIncomplete: true } },
  { path: '/onboarding', component: () => import('@/modules/onboarding/OnboardingView.vue'), meta: { layout: 'auth', title: 'Set up your business', allowIncomplete: true } },

  { path: '/', component: () => import('@/modules/dashboard/DashboardView.vue'), meta: { permission: ['dashboard.view'], title: 'Dashboard' } },
  { path: '/pos', component: () => import('@/modules/sales/PosView.vue'), meta: { permission: ['sales.create'], feature: 'sales.pos', title: 'Point of sale' } },
  { path: '/promotions', component: () => import('@/modules/sales/PromotionsView.vue'), meta: { permission: ['promotions.view', 'promotions.manage'], feature: 'sales.pos', title: 'Promotions' } },
  { path: '/sales', component: () => import('@/modules/sales/SalesHistoryView.vue'), meta: { permission: ['sales.view', 'sales.view_all'], feature: 'sales.pos', title: 'Sales' } },
  { path: '/sales/offline-review', component: () => import('@/modules/sales/OfflineReviewView.vue'), meta: { permission: ['sales.offline_review'], feature: 'pos_advanced.offline', title: 'Offline review' } },
  { path: '/sales/:id', component: () => import('@/modules/sales/SaleDetailView.vue'), meta: { permission: ['sales.view', 'sales.view_all'], feature: 'sales.pos', title: 'Sale' } },
  { path: '/sales/:id/receipt', component: () => import('@/modules/sales/ReceiptView.vue'), meta: { permission: ['sales.view', 'sales.view_all'], layout: 'bare', title: 'Receipt' } },

  { path: '/customers', component: () => import('@/modules/crm/CustomersView.vue'), meta: { permission: ['customers.view'], feature: 'crm.customers', title: 'Customers' } },
  { path: '/customers/telegram', component: () => import('@/modules/crm/TelegramView.vue'), meta: { permission: ['customers.message'], feature: 'crm.messaging', title: 'Telegram' } },
  { path: '/customers/:id', component: () => import('@/modules/crm/CustomerDetailView.vue'), meta: { permission: ['customers.view'], feature: 'crm.customers', title: 'Customer' } },
  { path: '/products', component: () => import('@/modules/products/ProductsView.vue'), meta: { permission: ['products.view'], feature: 'inventory.products', title: 'Products' } },
  { path: '/products/:id', component: () => import('@/modules/products/ProductDetailView.vue'), meta: { permission: ['products.view'], feature: 'inventory.products', title: 'Product' } },
  { path: '/printers', component: () => import('@/modules/hardware/PrintersView.vue'), meta: { permission: ['sales.create', 'printers.manage'], feature: 'pos_advanced.hardware', title: 'Printers' } },
  { path: '/kitchen', component: () => import('@/modules/hardware/KitchenScreenView.vue'), meta: { permission: ['kitchen.display'], feature: 'pos_advanced.hardware', layout: 'bare', title: 'Kitchen screen' } },
  { path: '/customer-display', component: () => import('@/modules/hardware/CustomerDisplayView.vue'), meta: { permission: ['sales.create'], feature: 'pos_advanced.hardware', layout: 'bare', title: 'Customer screen' } },
  { path: '/labels', component: () => import('@/modules/hardware/LabelsView.vue'), meta: { permission: ['products.view'], feature: 'pos_advanced.hardware', title: 'Labels' } },
  { path: '/tables', component: () => import('@/modules/sales/TablesView.vue'), meta: { permission: ['tables.manage'], feature: 'pos_advanced.tables', title: 'Tables' } },
  { path: '/item-options', component: () => import('@/modules/products/ItemOptionsView.vue'), meta: { permission: ['products.view'], feature: 'pos_advanced.options', title: 'Item options' } },
  { path: '/categories', component: () => import('@/modules/products/CategoriesView.vue'), meta: { permission: ['products.view'], feature: 'inventory.products', title: 'Categories' } },
  { path: '/inventory', component: () => import('@/modules/inventory/InventoryView.vue'), meta: { permission: ['stock.view'], feature: 'inventory.stock', title: 'Inventory' } },
  { path: '/inventory/operations/new', component: () => import('@/modules/inventory/StockOperationView.vue'), meta: { permission: ['stock.receive', 'stock.issue', 'stock.adjust'], feature: 'inventory.stock', title: 'Record stock' } },
  { path: '/inventory/counts', component: () => import('@/modules/inventory/StockCountsView.vue'), meta: { permission: ['stock.count', 'stock.count.approve'], feature: 'inventory.counts', title: 'Stock counts' } },
  { path: '/inventory/counts/:id', component: () => import('@/modules/inventory/StockCountDetailView.vue'), meta: { permission: ['stock.count', 'stock.count.approve'], feature: 'inventory.counts', title: 'Stock count' } },
  { path: '/inventory/transfers', component: () => import('@/modules/inventory/TransfersView.vue'), meta: { permission: ['stock.transfer'], feature: 'inventory.transfers', title: 'Transfers' } },

  { path: '/reports', component: () => import('@/modules/reports/ReportsView.vue'), meta: { permission: ['reports.sales', 'reports.inventory'], feature: 'reports.basic', title: 'Reports' } },

  // Finance & Accounting, Tax, Payroll (entitlement-gated)
  { path: '/finance/purchases', component: () => import('@/modules/finance/PurchasesView.vue'), meta: { permission: ['purchases.view', 'suppliers.view'], feature: 'finance.purchasing', title: 'Purchases' } },
  { path: '/finance/purchases/new', component: () => import('@/modules/finance/PurchaseFormView.vue'), meta: { permission: ['purchases.manage'], feature: 'finance.purchasing', title: 'New purchase' } },
  { path: '/finance/purchases/:id', component: () => import('@/modules/finance/PurchaseDetailView.vue'), meta: { permission: ['purchases.view'], feature: 'finance.purchasing', title: 'Purchase' } },
  { path: '/finance/purchases/:id/edit', component: () => import('@/modules/finance/PurchaseFormView.vue'), meta: { permission: ['purchases.manage'], feature: 'finance.purchasing', title: 'Edit purchase' } },
  { path: '/finance/expenses', component: () => import('@/modules/finance/ExpensesView.vue'), meta: { permission: ['expenses.view'], feature: 'finance.expenses', title: 'Expenses' } },
  { path: '/finance/cash', component: () => import('@/modules/finance/CashView.vue'), meta: { permission: ['cash.view'], feature: 'finance.cash_bank', title: 'Cash & bank' } },
  { path: '/finance/cash-sessions', component: () => import('@/modules/finance/CashSessionsView.vue'), meta: { permission: ['cash_sessions.operate', 'cash_sessions.approve'], feature: 'finance.cash_closing', title: 'Cash register' } },
  { path: '/finance/accounts', component: () => import('@/modules/finance/AccountsView.vue'), meta: { permission: ['accounts.view'], feature: 'finance.ledger', title: 'Chart of accounts' } },
  { path: '/finance/journals', component: () => import('@/modules/finance/JournalsView.vue'), meta: { permission: ['accounts.view'], feature: 'finance.ledger', title: 'Journal & ledger' } },
  { path: '/finance/closing', component: () => import('@/modules/finance/ClosingView.vue'), meta: { permission: ['opening_balances.manage', 'periods.close'], feature: 'finance.closing', title: 'Opening & closing' } },
  { path: '/finance/tax', component: () => import('@/modules/finance/TaxView.vue'), meta: { permission: ['tax.view', 'tax.manage'], feature: 'tax.engine', title: 'Tax' } },
  // Customers moved to CRM (Free plan); the old Finance address still works.
  { path: '/finance/customers', redirect: '/customers' },
  { path: '/finance/reports', component: () => import('@/modules/finance/FinancialReportsView.vue'), meta: { permission: ['finance_reports.view', 'tax_reports.view'], feature: 'finance.reports', title: 'Financial reports' } },
  { path: '/payroll', component: () => import('@/modules/payroll/PayrollView.vue'), meta: { permission: ['payroll.view', 'employees.view'], feature: 'payroll.core', title: 'Payroll' } },
  { path: '/payroll/runs/:id', component: () => import('@/modules/payroll/PayrollRunView.vue'), meta: { permission: ['payroll.view'], feature: 'payroll.core', title: 'Payroll run' } },
  { path: '/payroll/runs/:id/payslips/:payslipId', component: () => import('@/modules/payroll/PayslipView.vue'), meta: { permission: ['payroll.view'], feature: 'payroll.core', layout: 'bare', title: 'Payslip' } },

  { path: '/settings', component: () => import('@/modules/settings/SettingsView.vue'), meta: { permission: ['settings.view', 'settings.manage'], title: 'Settings' } },
  { path: '/settings/users', component: () => import('@/modules/settings/UsersView.vue'), meta: { permission: ['users.view', 'roles.manage'], title: 'Users & roles' } },
  { path: '/settings/subscription', component: () => import('@/modules/settings/SubscriptionView.vue'), meta: { permission: ['subscription.view', 'subscription.manage'], title: 'Subscription' } },
  { path: '/settings/audit', component: () => import('@/modules/settings/AuditLogView.vue'), meta: { permission: ['audit.view'], title: 'Audit log' } },
  { path: '/account', component: () => import('@/modules/settings/AccountView.vue'), meta: { title: 'My account' } },
  { path: '/upgrade', component: () => import('@/modules/settings/UpgradeView.vue'), meta: { title: 'Upgrade' } },

  { path: '/platform', component: () => import('@/modules/platform/PlatformOrganizationsView.vue'), meta: { layout: 'platform', title: 'Businesses' } },
  { path: '/platform/organizations/:id', component: () => import('@/modules/platform/PlatformOrganizationView.vue'), meta: { layout: 'platform', title: 'Business' } },
  { path: '/platform/plans', component: () => import('@/modules/platform/PlatformPlansView.vue'), meta: { layout: 'platform', title: 'Plans & modules' } },
  { path: '/platform/requests', component: () => import('@/modules/platform/PlatformRequestsView.vue'), meta: { layout: 'platform', title: 'Requests' } },

  { path: '/forbidden', component: () => import('@/modules/system/ForbiddenView.vue'), meta: { title: 'No access' } },
  { path: '/:pathMatch(.*)*', component: () => import('@/modules/system/NotFoundView.vue'), meta: { title: 'Not found' } },
];

export const router = createRouter({
  history: createWebHistory(),
  routes,
  scrollBehavior: (_to, _from, saved) => saved ?? { top: 0 },
});

/** Module routes registered by feature modules (Finance, Payroll) at startup. */
export function registerRoutes(extra: RouteRecordRaw[]) {
  for (const r of extra) router.addRoute(r);
}

router.beforeEach(async (to) => {
  if (to.meta.open) return true;
  const session = useSession();
  if (!session.loaded) await session.loadUser();
  if (to.meta.public) return session.isAuthenticated ? '/' : true;
  if (!session.isAuthenticated) return { path: '/login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : {} };

  if (to.meta.layout === 'platform') return session.platformRole ? true : '/forbidden';

  if (!session.context) {
    const ok = await session.ensureOrganization().catch(() => false);
    if (!ok) return to.path === '/select-business' ? true : '/select-business';
  }
  const ctx = session.context;
  if (!ctx) return to.path === '/select-business' ? true : '/select-business';
  if (ctx.member.mustChangePassword && to.path !== '/change-password') return '/change-password';
  if (!ctx.organization.onboardingCompleted && ctx.member.isOwner && !to.meta.allowIncomplete) return '/onboarding';
  if (to.meta.feature && session.feature(to.meta.feature) === 'none') return { path: '/upgrade', query: { feature: to.meta.feature, from: to.fullPath } };
  if (to.meta.permission && !session.can(to.meta.permission)) {
    // The dashboard is the default landing page; send users without it to their first permitted page.
    if (to.path === '/') return session.can('sales.create') ? '/pos' : session.can('kitchen.display') && session.hasFeature('pos_advanced.hardware') ? '/kitchen' : session.can('products.view') ? '/products' : '/account';
    return '/forbidden';
  }
  return true;
});

router.afterEach((to) => {
  const session = useSession();
  document.title = [to.meta.title, session.organization?.name, 'Business Management'].filter(Boolean).join(' · ');
});
