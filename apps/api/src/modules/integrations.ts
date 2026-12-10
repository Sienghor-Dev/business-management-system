import { subscribe } from '../shared/events';
import { CashSessionRepository } from './cash/infrastructure/cash-session-repository';
import { ensureSessionDrawers } from './cash/application/cash-session-service';
import { registerCashSessionLocator, registerCustomerDirectory, registerCustomerMessenger, registerLoyaltyProgram, registerSaleTaxResolver } from './sales/application/ports';
import { MessagingService } from './crm/application/messaging-service';
import { customerDirectory } from './crm/application/customer-service';
import { loyaltyHandlers, loyaltyProgram } from './crm/application/loyalty-service';
import { saleTaxResolver } from './tax/infrastructure/tax-rate-resolver';
import { postSaleCompleted, postSaleRefunded, postSaleVoided, postStockValueChange } from './finance/application/operational-postings';
import { registerFinanceProvisioner } from './finance/infrastructure/finance-provisioning';
import { seedCambodiaTax } from './tax/infrastructure/tax-provisioning';
import { seedPayrollDefaults } from './payroll/infrastructure/payroll-provisioning';
import { BusinessOnboarding } from './onboarding/application/business-onboarding';
import { organizationProvisioning } from './tenancy/application/organization-provisioning';
import { installBaseRoles, installModuleRoleTemplates } from './access-control/infrastructure/role-provisioning';
import { activateDefaultPlan } from './subscriptions/application/subscription-service';
import { registerEntitlementChangeHandler } from './subscriptions/application/ports';

/**
 * Registration / onboarding orchestrator (audit F-16) with its ports bound to the owning modules:
 * tenancy creates the business and owner membership, access control the default roles,
 * subscriptions the free plan. Constructor injection — no module imports another for this.
 */
export function createBusinessOnboarding() {
  return new BusinessOnboarding({
    organizations: organizationProvisioning,
    roles: {
      async installDefaultRoles(tx, organizationId) {
        const ids = await installBaseRoles(tx, organizationId);
        return { ownerRoleId: ids.get('owner')! };
      },
    },
    plans: { activateDefaultPlan: (tx, organizationId, actorUserId) => activateDefaultPlan(tx, organizationId, { userId: actorUserId }).then(() => undefined) },
  });
}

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

  // A plan change installs the module role templates it unlocks (e.g. Accountant), in the same transaction.
  registerEntitlementChangeHandler(installModuleRoleTemplates);

  registerSaleTaxResolver(saleTaxResolver);
  registerLoyaltyProgram(loyaltyProgram);
  registerCustomerDirectory(customerDirectory);
  registerCustomerMessenger({ sendTo: (scope, deps, customerId, text, label) => new MessagingService(scope, deps).sendTo(customerId, text, label) });
  registerCashSessionLocator({
    openSessionFor: async (tx, scope) => {
      const id = await new CashSessionRepository(tx, scope.tenant.organizationId).openSessionIdFor(scope.tenant.userId);
      // Registers opened before per-currency drawers get their second drawer on their next sale.
      if (id) await ensureSessionDrawers(tx, scope, id);
      return id;
    },
    sessionAt: async (tx, scope, at) => {
      const s = await new CashSessionRepository(tx, scope.tenant.organizationId).sessionCovering(scope.tenant.userId, at);
      return s ? { id: s.id, open: s.status === 'open' } : null;
    },
  });

  subscribe('sale.completed', (tx, scope, e) => postSaleCompleted(tx, scope, e.saleId));
  subscribe('sale.voided', (tx, scope, e) => postSaleVoided(tx, scope, e.saleId));
  subscribe('sale.refunded', (tx, scope, e) => postSaleRefunded(tx, scope, e.saleId, e.refundId));
  // Loyalty points follow the sale (CRM): recorded, given back on a void, taken back on a refund.
  subscribe('sale.completed', (tx, scope, e) => loyaltyHandlers.saleCompleted(tx, scope, e.saleId));
  subscribe('sale.voided', (tx, scope, e) => loyaltyHandlers.saleVoided(tx, scope, e.saleId));
  subscribe('sale.refunded', (tx, scope, e) => loyaltyHandlers.saleRefunded(tx, scope, e.saleId, e.refundId));
  subscribe('stock.operation_posted', (tx, scope, e) =>
    postStockValueChange(tx, scope, { type: 'stock_operation', id: e.operationId, opening: e.operationType === 'opening', label: `Stock ${e.operationType}` }),
  );
  subscribe('stock.count_completed', (tx, scope, e) => postStockValueChange(tx, scope, { type: 'stock_count', id: e.countId, label: 'Stock count' }));
}
