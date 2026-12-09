import type { DbExecutor } from '@bms/database';
import type { RecipeInput } from '@bms/contracts';
import { BusinessRuleError, NotFoundError, dec, mul, normalize, toMoney, toQuantity } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { RecipeRepository, type IngredientInfo, type IngredientLine } from '../infrastructure/recipe-repository';

/**
 * Recipes (Pro): a product made to order lists what one unit uses ("Latte = 18 g coffee + 0.2 L milk"), and
 * an item option can add or swap ingredients ("Large = +0.1 L milk"). Selling takes the ingredients off the
 * stock of the store that sold the item; the product itself has no stock of its own.
 */
export class RecipeService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new RecipeRepository(db, this.scope.tenant.organizationId);
  }
  private get showCosts() {
    return hasFeature(this.scope.tenant, 'finance.costing', 'read') && can(this.scope.tenant, 'costing.view');
  }

  private present(lines: IngredientLine[], info: IngredientInfo[]) {
    const byId = new Map(info.map((i) => [i.id, i]));
    const showCosts = this.showCosts;
    return lines.map((l) => {
      const i = byId.get(l.ingredientId)!;
      return {
        ingredientId: l.ingredientId, name: i.name, sku: i.sku, unitCode: i.unitCode, quantity: normalize(l.quantity), onHand: i.onHand,
        ...(showCosts ? { averageCost: i.averageCost, cost: toMoney(mul(l.quantity, i.averageCost)) } : {}),
      };
    });
  }

  async get(productId: string) {
    const repo = this.repo();
    if (!(await repo.findProduct(productId))) throw new NotFoundError('Product');
    const lines = await repo.recipesOf([productId]);
    const view = this.present(lines, await repo.ingredients(lines.map((l) => l.ingredientId)));
    return {
      productId,
      lines: view,
      usedAsIngredient: await repo.usedAsIngredient(productId),
      ...(this.showCosts ? { cost: toMoney(view.reduce((s, l) => s.plus(l.cost ?? 0), dec(0))) } : {}),
    };
  }

  /** Check ingredients: stock items whose stock is tracked, without variants or recipes of their own. */
  private async checkIngredients(tx: DbExecutor, lines: IngredientLine[], selfId?: string) {
    const repo = this.repo(tx);
    const info = await repo.ingredients(lines.map((l) => l.ingredientId));
    const byId = new Map(info.map((i) => [i.id, i]));
    const withRecipes = await repo.withRecipes(lines.map((l) => l.ingredientId));
    for (const l of lines) {
      const i = byId.get(l.ingredientId);
      if (!i) throw new NotFoundError('Ingredient');
      if (l.ingredientId === selfId) throw new BusinessRuleError('A product cannot be an ingredient of itself');
      if (i.hasVariants) throw new BusinessRuleError(`"${i.name}" has variants: choose one of them as the ingredient`);
      if (withRecipes.has(i.id)) throw new BusinessRuleError(`"${i.name}" is made from a recipe itself, so it cannot be an ingredient`);
      if (i.productType !== 'stock' || !i.trackInventory) throw new BusinessRuleError(`"${i.name}" does not keep stock, so it cannot be an ingredient. Turn on stock tracking for it first.`);
    }
    return info;
  }

  async set(productId: string, input: RecipeInput) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const product = await repo.findProduct(productId);
      if (!product) throw new NotFoundError('Product');
      const lines = input.lines.map((l) => ({ ingredientId: l.ingredientId, quantity: toQuantity(l.quantity) }));
      if (lines.length) {
        if (product.hasVariants) throw new BusinessRuleError('Give each variant its own recipe, not the product that groups them');
        if (await repo.usedAsIngredient(productId)) throw new BusinessRuleError(`"${product.name}" is an ingredient of other products, so it cannot have a recipe`);
        await this.checkIngredients(tx, lines, productId);
        // Made to order: its ingredients are counted, so the product stops keeping stock of its own.
        if (product.trackInventory) {
          const onHand = await repo.onHand(productId);
          if (!dec(onHand).eq(0)) throw new BusinessRuleError(`"${product.name}" has ${normalize(onHand)} in stock. Bring its stock to zero before giving it a recipe.`);
          await repo.stopTracking(productId);
        }
      }
      await repo.setRecipe(productId, lines);
      await audit(tx, this.scope, {
        action: 'product.recipe_set', entityType: 'product', entityId: productId,
        summary: lines.length ? `Recipe of "${product.name}": ${lines.length} ingredient${lines.length === 1 ? '' : 's'}` : `Recipe of "${product.name}" removed`,
      });
    }).then(() => this.get(productId));
  }

  /** Ingredients each option of a group adds or takes away, keyed by option. */
  async forGroup(groupId: string) {
    const repo = this.repo();
    const rows = await repo.optionIngredientsOfGroup(groupId);
    const info = await repo.ingredients([...new Set(rows.map((r) => r.ingredientId))]);
    const out: Record<string, ReturnType<RecipeService['present']>> = {};
    for (const r of rows) (out[r.optionId] ??= []).push(...this.present([r], info));
    return out;
  }

  async setForOption(optionId: string, input: RecipeInput) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const option = await repo.findOption(optionId);
      if (!option) throw new NotFoundError('Option');
      const lines = input.lines.map((l) => ({ ingredientId: l.ingredientId, quantity: toQuantity(l.quantity) }));
      const info = await this.checkIngredients(tx, lines);
      await repo.setOptionIngredients(optionId, lines);
      await audit(tx, this.scope, {
        action: 'option.ingredients_set', entityType: 'option', entityId: optionId,
        summary: `Ingredients of ${option.groupName} "${option.name}": ${lines.length ? lines.map((l) => `${dec(l.quantity).gt(0) ? '+' : ''}${normalize(l.quantity)} ${info.find((i) => i.id === l.ingredientId)!.name}`).join(', ') : 'none'}`,
      });
      return { optionId, lines: this.present(lines, info) };
    });
  }
}

/**
 * The ingredients each sale line uses: the product's recipe plus what its options add or take away, times the
 * quantity sold. An ingredient whose total comes to zero or less (an option took it out) is not used.
 */
export async function resolveIngredients(db: DbExecutor, organizationId: string, lines: { productId: string; quantity: string; optionIds: string[] }[]) {
  const repo = new RecipeRepository(db, organizationId);
  const [recipes, opts] = await Promise.all([
    repo.recipesOf([...new Set(lines.map((l) => l.productId))]),
    repo.optionIngredientsOf([...new Set(lines.flatMap((l) => l.optionIds))]),
  ]);
  if (!recipes.length && !opts.length) return lines.map(() => [] as IngredientLine[]);
  return lines.map((l) => {
    const perUnit = new Map<string, ReturnType<typeof dec>>();
    const add = (id: string, q: string) => perUnit.set(id, (perUnit.get(id) ?? dec(0)).plus(q));
    for (const r of recipes) if (r.productId === l.productId) add(r.ingredientId, r.quantity);
    for (const o of opts) if (l.optionIds.includes(o.optionId)) add(o.ingredientId, o.quantity);
    return [...perUnit]
      .filter(([, q]) => q.gt(0))
      .map(([ingredientId, q]) => ({ ingredientId, quantity: toQuantity(q.times(l.quantity)) }))
      .filter((x) => dec(x.quantity).gt(0));
  });
}
