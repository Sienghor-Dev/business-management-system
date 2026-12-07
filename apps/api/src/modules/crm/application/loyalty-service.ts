import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { hasFeature, type ServiceScope } from '../../../shared/context';
import type { LoyaltyProgram } from '../../sales/application/ports';
import { CrmRepository } from '../infrastructure/crm-repository';
import { earnReversalDue, type LoyaltyRules } from '@bms/shared';

const repoOf = (tx: DbExecutor, scope: ServiceScope) => new CrmRepository(tx, scope.tenant.organizationId);

/** Loyalty rules, point adjustments and history (CRM & Loyalty add-on). */
export class LoyaltyService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return repoOf(db, this.scope);
  }

  async settings() {
    const s = await this.repo().settings();
    const usd = this.scope.tenant.organization.baseCurrency !== 'KHR';
    // Suggested starting rules until the business saves its own: 1 point per 1,000 ៛ (or $1), worth 10 ៛ (or 1¢).
    return s ?? { enabled: false, spendPerPoint: usd ? '1.0000' : '1000.0000', pointValue: usd ? '0.0100' : '10.0000', minRedeemPoints: 0, updatedAt: null };
  }

  async saveSettings(input: { enabled: boolean; spendPerPoint: string; pointValue: string; minRedeemPoints: number }) {
    return this.scope.db.transaction(async (tx) => {
      const s = await this.repo(tx).saveSettings({ ...input, spendPerPoint: toMoney(input.spendPerPoint), pointValue: toMoney(input.pointValue), updatedBy: this.scope.tenant.userId });
      await audit(tx, this.scope, {
        action: 'loyalty.settings_updated', entityType: 'organization', entityId: this.scope.tenant.organizationId,
        summary: `Loyalty ${input.enabled ? 'on' : 'off'}: 1 point per ${input.spendPerPoint}, worth ${input.pointValue}, minimum ${input.minRedeemPoints} to redeem`,
      });
      return s;
    });
  }

  async history(customerId: string, page: number, pageSize: number) {
    if ((await this.repo().points(customerId)) === null) throw new NotFoundError('Customer');
    return this.repo().history(customerId, page, pageSize);
  }

  /** A manager adds or removes points, with the reason kept on the history. */
  async adjust(customerId: string, input: { points: number; reason: string }) {
    return this.scope.db.transaction(async (tx) => {
      const c = await this.repo(tx).lockPoints(customerId);
      if (!c) throw new NotFoundError('Customer');
      if (input.points < 0 && c.loyaltyPoints + input.points < 0) throw new BusinessRuleError(`${c.name} has only ${c.loyaltyPoints} points`);
      const row = await this.repo(tx).movePoints(c.id, c.loyaltyPoints, { type: 'adjustment', points: input.points, note: input.reason, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'loyalty.adjusted', entityType: 'customer', entityId: c.id, summary: `${input.points > 0 ? '+' : ''}${input.points} points for ${c.name}: ${input.reason}` });
      return row;
    });
  }
}

/** Rules in force for a sale, or null when the business has no loyalty (not entitled, or switched off). */
async function activeRules(tx: DbExecutor, scope: ServiceScope): Promise<LoyaltyRules | null> {
  if (!hasFeature(scope.tenant, 'crm.loyalty')) return null;
  const s = await repoOf(tx, scope).settings();
  return s?.enabled ? { spendPerPoint: s.spendPerPoint, pointValue: s.pointValue, minRedeemPoints: s.minRedeemPoints } : null;
}

/** What Sales uses at the till (registered in modules/integrations.ts). */
export const loyaltyProgram: LoyaltyProgram = {
  rules: activeRules,
  async balance(tx, scope, customerId, opts) {
    const repo = repoOf(tx, scope);
    if (opts.lock) return (await repo.lockPoints(customerId))?.loyaltyPoints ?? null;
    return repo.points(customerId);
  },
};

/**
 * Sale events (run inside the sale's transaction). The sale row already says how many points were
 * earned and used; these record them on the customer. Reversals run whatever the current plan, so
 * the ledger always matches the sales.
 */
export const loyaltyHandlers = {
  async saleCompleted(tx: DbExecutor, scope: ServiceScope, saleId: string) {
    const repo = repoOf(tx, scope);
    const sale = await repo.saleFacts(saleId);
    if (!sale?.customerId || (!sale.earned && !sale.redeemed)) return;
    const c = await repo.lockPoints(sale.customerId);
    if (!c) return;
    let balance = c.loyaltyPoints;
    const by = scope.tenant.userId;
    if (sale.redeemed) {
      if (balance < sale.redeemed) throw new BusinessRuleError(`${c.name} has only ${balance} points`);
      balance = (await repo.movePoints(c.id, balance, { type: 'redeem', points: -sale.redeemed, saleId, createdBy: by })).balanceAfter;
    }
    if (sale.earned) await repo.movePoints(c.id, balance, { type: 'earn', points: sale.earned, saleId, createdBy: by });
  },

  async saleVoided(tx: DbExecutor, scope: ServiceScope, saleId: string) {
    const repo = repoOf(tx, scope);
    const sale = await repo.saleFacts(saleId);
    if (!sale?.customerId || (!sale.earned && !sale.redeemed)) return;
    const c = await repo.lockPoints(sale.customerId);
    if (!c) return;
    let balance = c.loyaltyPoints;
    const by = scope.tenant.userId;
    const note = `Sale ${sale.saleNo} voided`;
    const earnedLeft = sale.earned - (await repo.movedForSale(saleId, 'earn_reversal'));
    if (earnedLeft > 0) balance = (await repo.movePoints(c.id, balance, { type: 'earn_reversal', points: -earnedLeft, saleId, note, createdBy: by })).balanceAfter;
    const redeemedLeft = sale.redeemed - (await repo.movedForSale(saleId, 'redeem_reversal'));
    if (redeemedLeft > 0) await repo.movePoints(c.id, balance, { type: 'redeem_reversal', points: redeemedLeft, saleId, note, createdBy: by });
  },

  async saleRefunded(tx: DbExecutor, scope: ServiceScope, saleId: string, refundId: string) {
    const repo = repoOf(tx, scope);
    const sale = await repo.saleFacts(saleId);
    if (!sale?.customerId || !sale.earned) return;
    const due = earnReversalDue(sale.earned, sale.total, sale.refundedTotal, await repo.movedForSale(saleId, 'earn_reversal'));
    if (!due) return;
    const c = await repo.lockPoints(sale.customerId);
    if (!c) return;
    await repo.movePoints(c.id, c.loyaltyPoints, { type: 'earn_reversal', points: -due, saleId, refundId, note: `Refund on sale ${sale.saleNo}`, createdBy: scope.tenant.userId });
  },
};
