import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { COSTING_POLICIES, type CostingMethod } from '../../inventory/domain/costing';
import { FinanceSettingsRepository } from '../infrastructure/finance-settings-repository';

export interface FinanceSettingsInput {
  costingMethod?: CostingMethod; cashVarianceApprovalThreshold?: string; expenseSelfApprovalLimit?: string; fiscalYearStartMonth?: number;
  selfApprovalPolicy?: 'allowed' | 'sole_approver_only'; expenseSecondApprovalThreshold?: string | null;
}

export class FinanceSettingsService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new FinanceSettingsRepository(db, this.scope.tenant.organizationId);
  }

  async get() {
    const repo = this.repo();
    const s = await repo.get();
    if (!s) return null;
    return {
      ...s,
      costingMethods: Object.values(COSTING_POLICIES).map(({ method, label, description }) => ({ method, label, description })),
      /** The costing method is an accounting policy: fixed once stock has been valued under it. */
      costingMethodLocked: await repo.hasStockMovements(),
    };
  }

  async update(input: FinanceSettingsInput) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const current = await repo.get();
      if (!current) throw new NotFoundError('Finance settings');
      if (input.costingMethod && input.costingMethod !== current.costingMethod && (await repo.hasStockMovements())) {
        throw new BusinessRuleError('The costing method cannot change after stock has been valued with it. Changing it would make past cost of goods sold inconsistent.');
      }
      await repo.update(input);
      await audit(tx, this.scope, { action: 'finance.settings_updated', entityType: 'finance_settings', entityId: this.scope.tenant.organizationId, summary: 'Finance settings updated', changes: { ...input } });
    });
    return this.get();
  }
}
