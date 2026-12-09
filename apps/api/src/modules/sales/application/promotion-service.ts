import type { PromotionInput } from '@bms/contracts';
import { BusinessRuleError, FeatureLockedError, NotFoundError, dec, toBusinessDate } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { hasFeature, type ServiceScope } from '../../../shared/context';
import { PromotionRepository } from '../infrastructure/promotion-repository';

/** Where a promotion stands today, for lists and the POS. */
export type PromotionState = 'running' | 'scheduled' | 'ended' | 'sold_out' | 'paused' | 'archived';

/** Automatic discounts managed by the business (applied at the POS by SaleService). */
export class PromotionService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db = this.scope.db) {
    return new PromotionRepository(db, this.scope.tenant.organizationId);
  }
  private get today() {
    return toBusinessDate(new Date(), this.scope.tenant.organization.timezone);
  }

  private state(p: { status: string; startsOn: string | null; endsOn: string | null; maxTotalUnits: string | null; unitsUsed: string }): PromotionState {
    if (p.status === 'archived' || p.status === 'paused') return p.status;
    if (p.maxTotalUnits !== null && dec(p.unitsUsed).gte(p.maxTotalUnits)) return 'sold_out';
    if (p.startsOn && p.startsOn > this.today) return 'scheduled';
    if (p.endsOn && p.endsOn < this.today) return 'ended';
    return 'running';
  }

  async list() {
    const rows = await this.repo().list();
    const targets = await this.repo().targets(rows.map((r) => r.id));
    return rows.map((r) => ({ ...r, state: this.state(r), targets: targets.filter((t) => t.promotionId === r.id) }));
  }

  async get(id: string) {
    const row = await this.repo().get(id);
    if (!row) throw new NotFoundError('Promotion');
    return { ...row, state: this.state(row), targets: await this.repo().targets([id]) };
  }

  private async checkTargets(repo: PromotionRepository, input: PromotionInput) {
    const productIds = input.appliesTo === 'products' ? [...new Set(input.productIds)] : [];
    const categoryIds = input.appliesTo === 'categories' ? [...new Set(input.categoryIds)] : [];
    const optionIds = input.appliesTo === 'options' ? [...new Set(input.optionIds)] : [];
    // Promotions on options ("free topping") belong to item options (Pro).
    if (optionIds.length && !hasFeature(this.scope.tenant, 'pos_advanced.options')) throw new FeatureLockedError('Item options');
    const [products, categories, opts] = await Promise.all([repo.existingProducts(productIds), repo.existingCategories(categoryIds), repo.existingOptions(optionIds)]);
    // Ids from another business are simply "not found" (tenant isolation).
    if (productIds.some((id) => !products.has(id))) throw new NotFoundError('Product');
    if (categoryIds.some((id) => !categories.has(id))) throw new NotFoundError('Category');
    if (optionIds.some((id) => !opts.has(id))) throw new NotFoundError('Option');
    return { productIds, categoryIds, optionIds };
  }

  private values(input: PromotionInput) {
    return {
      name: input.name, description: input.description ?? null, discountType: input.discountType, discountValue: input.discountValue,
      appliesTo: input.appliesTo, startsOn: input.startsOn ?? null, endsOn: input.endsOn ?? null,
      maxTotalUnits: input.maxTotalUnits ?? null, maxUnitsPerSale: input.maxUnitsPerSale ?? null, status: input.status,
    };
  }

  async create(input: PromotionInput) {
    const id = await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const targets = await this.checkTargets(repo, input);
      const row = await repo.insert({ ...this.values(input), createdBy: this.scope.tenant.userId });
      await repo.replaceTargets(row.id, targets.productIds, targets.categoryIds, targets.optionIds);
      await audit(tx, this.scope, { action: 'promotion.created', entityType: 'promotion', entityId: row.id, summary: `Promotion "${input.name}" created`, changes: input as unknown as Record<string, unknown> });
      return row.id;
    });
    return this.get(id);
  }

  async update(id: string, input: PromotionInput) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const before = await repo.get(id, { lock: true });
      if (!before || before.status === 'archived') throw new NotFoundError('Promotion');
      if (input.maxTotalUnits && dec(input.maxTotalUnits).lt(before.unitsUsed)) {
        throw new BusinessRuleError(`${dec(before.unitsUsed).toString()} units have already been sold on this promotion; the limit cannot be lower`);
      }
      const targets = await this.checkTargets(repo, input);
      await repo.update(id, this.values(input));
      await repo.replaceTargets(id, targets.productIds, targets.categoryIds, targets.optionIds);
      await audit(tx, this.scope, { action: 'promotion.updated', entityType: 'promotion', entityId: id, summary: `Promotion "${input.name}" updated`, changes: input as unknown as Record<string, unknown> });
    });
    return this.get(id);
  }

  async setStatus(id: string, status: 'active' | 'paused' | 'archived') {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const row = await repo.get(id, { lock: true });
      if (!row || row.status === 'archived') throw new NotFoundError('Promotion');
      await repo.update(id, { status });
      await audit(tx, this.scope, { action: `promotion.${status === 'active' ? 'resumed' : status}`, entityType: 'promotion', entityId: id, summary: `Promotion "${row.name}" ${status === 'active' ? 'resumed' : status}` });
    });
    return status === 'archived' ? { id, status } : this.get(id);
  }
}
