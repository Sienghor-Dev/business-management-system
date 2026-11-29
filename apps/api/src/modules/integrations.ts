import { subscribe } from '../shared/events';
import { CashSessionRepository } from './cash/infrastructure/cash-session-repository';
import { registerCashSessionLocator, registerSaleTaxResolver } from './sales/application/ports';
import { saleTaxResolver } from './tax/infrastructure/tax-rate-resolver';
import { postSaleCompleted, postSaleRefunded, postSaleVoided, postStockValueChange } from './finance/application/operational-postings';
import { registerFinanceProvisioner } from './finance/infrastructure/finance-provisioning';
import { seedCambodiaTax } from './tax/infrastructure/tax-provisioning';
import { seedPayrollDefaults } from './payroll/infrastructure/payroll-provisioning';

/**
 * Composition root for cross-module integrations (domain event subscriptions).
 * Modules never import each other's internals for side effects; they publish
 * events and this file wires subscribers. All handlers run inside the
 * publishing transaction and check entitlements themselves.
 */
let registered = false;
export function registerModuleIntegrations() {
  if (registered) return;
  registered = true;

  // Finance foundation seeds, in order: tax configuration, then payroll defaults (audit F-16).
  registerFinanceProvisioner('tax', seedCambodiaTax);
  registerFinanceProvisioner('payroll', seedPayrollDefaults);

  registerSaleTaxResolver(saleTaxResolver);
  registerCashSessionLocator({
    openSessionFor: (tx, scope) => new CashSessionRepository(tx, scope.tenant.organizationId).openSessionIdFor(scope.tenant.userId),
  });

  subscribe('sale.completed', (tx, scope, e) => postSaleCompleted(tx, scope, e.saleId));
  subscribe('sale.voided', (tx, scope, e) => postSaleVoided(tx, scope, e.saleId));
  subscribe('sale.refunded', (tx, scope, e) => postSaleRefunded(tx, scope, e.saleId, e.refundId));
  subscribe('stock.operation_posted', (tx, scope, e) =>
    postStockValueChange(tx, scope, { type: 'stock_operation', id: e.operationId, opening: e.operationType === 'opening', label: `Stock ${e.operationType}` }),
  );
  subscribe('stock.count_completed', (tx, scope, e) => postStockValueChange(tx, scope, { type: 'stock_count', id: e.countId, label: 'Stock count' }));
}
