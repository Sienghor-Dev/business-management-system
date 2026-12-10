import type { DbExecutor } from '@bms/database';
import type { OptionGroupInput } from '@bms/contracts';
import { BusinessRuleError, NotFoundError, dec } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { CatalogRepository } from '../infrastructure/catalog-repository';
import { OptionRepository, type GroupRow, type OptionRow } from '../infrastructure/option-repository';

export interface OptionGroupView extends GroupRow { options: OptionRow[] }

/** Item options (Advanced POS): groups of choices such as Size or Toppings, offered on products at the till. */
export class OptionService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new OptionRepository(db, this.scope.tenant.organizationId);
  }

  /** Groups with their options (in order) and how many active products offer each. */
  async list() {
    const repo = this.repo();
    const groups = await repo.groups();
    const [opts, counts] = await Promise.all([repo.optionsOf(groups.map((g) => g.id)), repo.productCounts()]);
    return groups.map((g) => ({ ...g, options: opts.filter((o) => o.groupId === g.id), productCount: counts.get(g.id) ?? 0 }));
  }

  private async save(tx: DbExecutor, id: string | null, input: OptionGroupInput) {
    const repo = this.repo(tx);
    const values = { name: input.name, minSelect: input.minSelect, maxSelect: input.maxSelect, active: input.active };
    if (id) await repo.updateGroup(id, values);
    else id = await repo.insertGroup(values);
    if (input.options.some((o) => o.id)) {
      const mine = new Set((await repo.optionsOf([id])).map((o) => o.id));
      if (input.options.some((o) => o.id && !mine.has(o.id))) throw new NotFoundError('Option');
    }
    // An option may tax the item with another code (e.g. "Take away"): it must be one of this business's.
    const catalog = new CatalogRepository(tx, this.scope.tenant.organizationId);
    for (const code of new Set(input.options.map((o) => o.taxCodeId).filter((x): x is string => !!x))) {
      if (!(await catalog.taxCodeExists(code))) throw new NotFoundError('Tax code');
    }
    await repo.replaceOptions(id, input.options.map((o) => ({ ...o, priceDelta: dec(o.priceDelta).toFixed(4) })));
    return id;
  }

  async create(input: OptionGroupInput) {
    return this.scope.db.transaction(async (tx) => {
      const id = await this.save(tx, null, input);
      await audit(tx, this.scope, { action: 'option_group.created', entityType: 'option_group', entityId: id, summary: `Option group "${input.name}" created with ${input.options.length} option${input.options.length === 1 ? '' : 's'}` });
      return this.view(tx, id);
    });
  }

  async update(id: string, input: OptionGroupInput) {
    return this.scope.db.transaction(async (tx) => {
      if (!(await this.repo(tx).findGroup(id))) throw new NotFoundError('Option group');
      await this.save(tx, id, input);
      await audit(tx, this.scope, { action: 'option_group.updated', entityType: 'option_group', entityId: id, summary: `Option group "${input.name}" updated` });
      return this.view(tx, id);
    });
  }

  /** Past sales keep the names and prices they were sold with. */
  async remove(id: string) {
    return this.scope.db.transaction(async (tx) => {
      const g = await this.repo(tx).findGroup(id);
      if (!g || !(await this.repo(tx).deleteGroup(id))) throw new NotFoundError('Option group');
      await audit(tx, this.scope, { action: 'option_group.deleted', entityType: 'option_group', entityId: id, summary: `Option group "${g.name}" deleted` });
      return { id };
    });
  }

  private async view(tx: DbExecutor, id: string): Promise<OptionGroupView> {
    const g = (await this.repo(tx).findGroup(id))!;
    return { ...g, options: await this.repo(tx).optionsOf([id]) };
  }

  /**
   * What the till needs: active groups with their active options, and the groups each product offers, in
   * order (the same shape is saved on the device for offline selling).
   */
  async forTill(productIds?: string[]) {
    const repo = this.repo();
    const groups = (await repo.groups()).filter((g) => g.active);
    const opts = await repo.optionsOf(groups.map((g) => g.id));
    const live = new Set(groups.map((g) => g.id));
    const byProduct: Record<string, string[]> = {};
    for (const [productId, ids] of await repo.groupIdsFor(productIds ?? (await repo.productsWithGroups()))) {
      const offered = ids.filter((g) => live.has(g));
      if (offered.length) byProduct[productId] = offered;
    }
    return {
      groups: groups.map((g) => ({ ...g, options: opts.filter((o) => o.groupId === g.id && o.active).map(({ id, name, priceDelta, isDefault, taxCodeId }) => ({ id, name, priceDelta, isDefault, taxCodeId })) })),
      byProduct,
    };
  }

  /** The groups a product offers, in order, with their options. */
  async forProduct(productId: string) {
    const ids = (await this.repo().groupIdsFor([productId])).get(productId) ?? [];
    const [groups, opts] = await Promise.all([this.repo().groups(ids), this.repo().optionsOf(ids)]);
    const byId = new Map(groups.map((g) => [g.id, g]));
    return ids.filter((g) => byId.has(g)).map((g) => ({ ...byId.get(g)!, options: opts.filter((o) => o.groupId === g) }));
  }

  async setForProduct(productId: string, groupIds: string[]) {
    return this.scope.db.transaction(async (tx) => {
      const product = await this.repo(tx).findProduct(productId);
      if (!product) throw new NotFoundError('Product');
      if (product.hasVariants) throw new BusinessRuleError('Add options to the variants of a product, not to the product that groups them');
      const unique = [...new Set(groupIds)];
      if ((await this.repo(tx).groups(unique)).length !== unique.length) throw new NotFoundError('Option group');
      await this.repo(tx).setProductGroups(productId, unique);
      await audit(tx, this.scope, { action: 'product.options_set', entityType: 'product', entityId: productId, summary: `Options on "${product.name}": ${unique.length} group${unique.length === 1 ? '' : 's'}` });
      return { productId, groupIds: unique };
    });
  }

  /** Offer a group on every product in a category and its sub-categories. */
  async attachToCategory(groupId: string, categoryId: string) {
    return this.scope.db.transaction(async (tx) => {
      const g = await this.repo(tx).findGroup(groupId);
      if (!g) throw new NotFoundError('Option group');
      const cat = await new CatalogRepository(tx, this.scope.tenant.organizationId).findCategory(categoryId);
      if (!cat) throw new NotFoundError('Category');
      const added = await this.repo(tx).attachToProducts(groupId, await this.repo(tx).productsInCategory(categoryId));
      await audit(tx, this.scope, { action: 'option_group.attached', entityType: 'option_group', entityId: groupId, summary: `"${g.name}" added to ${added} product${added === 1 ? '' : 's'} in "${cat.name}"` });
      return { added };
    });
  }
}

export interface ChosenOption { optionId: string; groupName: string; optionName: string; priceDelta: string; sortOrder: number; taxCodeId: string | null }

/**
 * Check a sale line's chosen options against what the product offers (active groups and options, the
 * minimum and maximum of each group) and return them in display order with their price changes.
 */
export async function resolveLineOptions(db: DbExecutor, organizationId: string, lines: { productId: string; options: string[]; productName: string }[]) {
  const repo = new OptionRepository(db, organizationId);
  const groupIdsByProduct = await repo.groupIdsFor([...new Set(lines.map((l) => l.productId))]);
  const allGroupIds = [...new Set([...groupIdsByProduct.values()].flat())];
  const [groups, opts] = await Promise.all([repo.groups(allGroupIds), repo.optionsOf(allGroupIds)]);
  const groupById = new Map(groups.map((g) => [g.id, g]));
  const optById = new Map(opts.map((o) => [o.id, o]));
  return lines.map((l) => {
    const offered = (groupIdsByProduct.get(l.productId) ?? []).map((id) => groupById.get(id)!).filter((g) => g?.active);
    const chosen = [...new Set(l.options)];
    for (const id of chosen) {
      const o = optById.get(id);
      if (!o || !offered.some((g) => g.id === o.groupId)) throw new BusinessRuleError(`An option chosen for "${l.productName}" is not offered on it`);
      if (!o.active) throw new BusinessRuleError(`"${o.name}" is no longer available for "${l.productName}"`);
    }
    const result: ChosenOption[] = [];
    offered.forEach((g, gi) => {
      const picked = chosen.map((id) => optById.get(id)!).filter((o) => o.groupId === g.id).sort((a, b) => a.sortOrder - b.sortOrder);
      if (picked.length < g.minSelect) throw new BusinessRuleError(g.minSelect === 1 && g.maxSelect === 1 ? `Choose a ${g.name.toLowerCase()} for "${l.productName}"` : `Choose at least ${g.minSelect} ${g.name.toLowerCase()} for "${l.productName}"`);
      if (picked.length > g.maxSelect) throw new BusinessRuleError(`Choose at most ${g.maxSelect} ${g.name.toLowerCase()} for "${l.productName}"`);
      for (const o of picked) result.push({ optionId: o.id, groupName: g.name, optionName: o.name, priceDelta: o.priceDelta, sortOrder: gi * 100 + o.sortOrder, taxCodeId: o.taxCodeId });
    });
    return result;
  });
}
