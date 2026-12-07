import { Hono } from 'hono';
import type { AppEnv } from '../config/env';
import { productRoutes } from './products/presentation/routes';
import { inventoryRoutes } from './inventory/presentation/routes';
import { salesRoutes } from './sales/presentation/routes';
import { currencyRoutes } from './currency/presentation/routes';
import { reportRoutes } from './reports/presentation/routes';
import { dashboardRoutes } from './dashboard/presentation/routes';
import { financeReady } from './finance/presentation/finance-middleware';
import { financeRoutes } from './finance/presentation/routes';
import { taxRoutes } from './tax/presentation/routes';
import { purchasingRoutes } from './purchasing/presentation/routes';
import { cashRoutes } from './cash/presentation/routes';
import { expenseRoutes } from './expenses/presentation/routes';
import { receivableRoutes } from './receivables/presentation/routes';
import { payrollRoutes } from './payroll/presentation/routes';
import { attachmentRoutes } from './attachments/presentation/routes';
import { crmRoutes } from './crm/presentation/routes';

/**
 * Business module routes (inventory, sales, finance, …): the composition root mounts each
 * module's own routes. Each route guards its own feature + permission.
 */
export const businessRoutes = new Hono<AppEnv>();
// Finance/Tax/Payroll endpoints need the business's Finance foundation (chart of accounts, tax, payroll seeds).
businessRoutes.use('/finance/*', financeReady());
businessRoutes.use('/payroll/*', financeReady());
businessRoutes
  .route('/', productRoutes)
  .route('/', inventoryRoutes)
  .route('/', salesRoutes)
  .route('/', currencyRoutes)
  .route('/', reportRoutes)
  .route('/', dashboardRoutes)
  .route('/', financeRoutes)
  .route('/', taxRoutes)
  .route('/', purchasingRoutes)
  .route('/', cashRoutes)
  .route('/', expenseRoutes)
  .route('/', receivableRoutes)
  .route('/', payrollRoutes)
  .route('/', attachmentRoutes)
  .route('/', crmRoutes);
