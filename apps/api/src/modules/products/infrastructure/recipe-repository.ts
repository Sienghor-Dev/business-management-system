import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { tables } from '@bms/database';
import { TenantRepository } from '../../../shared/repository';
import { rowsOf } from '../../../shared/sequences';

const { recipeLines, optionIngredients, products } = tables;

export interface IngredientLine { ingredientId: string; quantity: string }
export interface IngredientInfo {
  id: string; name: string; sku: string; unitCode: string | null; productType: 'stock' | 'service';
  trackInventory: boolean; hasVariants: boolean; status: string; onHand: string; averageCost: string;
}

/** Recipes (Pro): ingredients per product and per item option. */
export class RecipeRepository extends TenantRepository {
  async hasRecipe(productId: string) {
    const [r] = await this.db.select({ id: recipeLines.productId }).from(recipeLines)
      .where(and(eq(recipeLines.organizationId, this.organizationId), eq(recipeLines.productId, productId))).limit(1);
    return !!r;
  }

  /** Recipe lines of these products, in order. */
  async recipesOf(productIds: string[]) {
    if (!productIds.length) return [] as (IngredientLine & { productId: string })[];
    return this.db
      .select({ productId: recipeLines.productId, ingredientId: recipeLines.ingredientId, quantity: recipeLines.quantity })
      .from(recipeLines)
      .where(and(eq(recipeLines.organizationId, this.organizationId), inArray(recipeLines.productId, productIds)))
      .orderBy(asc(recipeLines.productId), asc(recipeLines.sortOrder));
  }

  async setRecipe(productId: string, lines: IngredientLine[]) {
    await this.db.delete(recipeLines).where(and(eq(recipeLines.organizationId, this.organizationId), eq(recipeLines.productId, productId)));
    if (lines.length) await this.db.insert(recipeLines).values(lines.map((l, i) => ({ ...l, productId, sortOrder: i, organizationId: this.organizationId })));
  }

  async optionIngredientsOf(optionIds: string[]) {
    if (!optionIds.length) return [] as (IngredientLine & { optionId: string })[];
    return this.db
      .select({ optionId: optionIngredients.optionId, ingredientId: optionIngredients.ingredientId, quantity: optionIngredients.quantity })
      .from(optionIngredients)
      .where(and(eq(optionIngredients.organizationId, this.organizationId), inArray(optionIngredients.optionId, optionIds)))
      .orderBy(asc(optionIngredients.optionId), asc(optionIngredients.sortOrder));
  }

  async setOptionIngredients(optionId: string, lines: IngredientLine[]) {
    await this.db.delete(optionIngredients).where(and(eq(optionIngredients.organizationId, this.organizationId), eq(optionIngredients.optionId, optionId)));
    if (lines.length) await this.db.insert(optionIngredients).values(lines.map((l, i) => ({ ...l, optionId, sortOrder: i, organizationId: this.organizationId })));
  }

  /** Whether a product is an ingredient of a recipe or an option (ingredients cannot have recipes of their own). */
  async usedAsIngredient(productId: string) {
    const r = rowsOf<{ n: number }>(await this.db.execute(sql`
      SELECT (SELECT count(*) FROM recipe_lines WHERE organization_id = ${this.organizationId} AND ingredient_id = ${productId})
           + (SELECT count(*) FROM option_ingredients WHERE organization_id = ${this.organizationId} AND ingredient_id = ${productId}) AS n`));
    return Number(r[0]?.n ?? 0) > 0;
  }

  /** Which of these products have a recipe. */
  async withRecipes(productIds: string[]) {
    if (!productIds.length) return new Set<string>();
    const rows = await this.db.selectDistinct({ id: recipeLines.productId }).from(recipeLines)
      .where(and(eq(recipeLines.organizationId, this.organizationId), inArray(recipeLines.productId, productIds)));
    return new Set(rows.map((r) => r.id));
  }

  /** Ingredient products with their unit, stock on hand and average cost over all stores. */
  async ingredients(ids: string[]): Promise<IngredientInfo[]> {
    if (!ids.length) return [];
    const rows = rowsOf<Record<string, unknown>>(await this.db.execute(sql`
      SELECT p.id, p.name, p.sku, u.code AS unit_code, p.product_type, p.track_inventory, p.has_variants, p.status,
             coalesce(sum(b.quantity), 0)::text AS on_hand,
             CASE WHEN coalesce(sum(b.quantity) FILTER (WHERE b.quantity > 0), 0) > 0
                  THEN (sum(b.total_value) FILTER (WHERE b.quantity > 0) / sum(b.quantity) FILTER (WHERE b.quantity > 0))::numeric(19, 4)::text
                  ELSE '0' END AS average_cost
      FROM products p
      LEFT JOIN units u ON u.id = p.unit_id
      LEFT JOIN inventory_balances b ON b.product_id = p.id AND b.organization_id = p.organization_id
      WHERE p.organization_id = ${this.organizationId} AND p.id IN (${sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `)})
      GROUP BY p.id, u.code`));
    return rows.map((r) => ({
      id: r.id as string, name: r.name as string, sku: r.sku as string, unitCode: r.unit_code as string | null,
      productType: r.product_type as 'stock' | 'service', trackInventory: r.track_inventory as boolean, hasVariants: r.has_variants as boolean,
      status: r.status as string, onHand: r.on_hand as string, averageCost: r.average_cost as string,
    }));
  }

  async findProduct(id: string) {
    const [p] = await this.db
      .select({ id: products.id, name: products.name, hasVariants: products.hasVariants, trackInventory: products.trackInventory, productType: products.productType })
      .from(products)
      .where(and(eq(products.id, id), eq(products.organizationId, this.organizationId)));
    return p ?? null;
  }

  async stopTracking(productId: string) {
    await this.db.update(products).set({ trackInventory: false }).where(and(eq(products.id, productId), eq(products.organizationId, this.organizationId)));
  }

  async onHand(productId: string) {
    const r = rowsOf<{ qty: string }>(await this.db.execute(sql`SELECT coalesce(sum(quantity), 0)::text AS qty FROM inventory_balances WHERE organization_id = ${this.organizationId} AND product_id = ${productId}`));
    return r[0]?.qty ?? '0';
  }

  /** The option and its group's name, for messages and the audit log. */
  async findOption(optionId: string) {
    const [o] = await this.db
      .select({ id: tables.options.id, name: tables.options.name, groupName: tables.optionGroups.name })
      .from(tables.options)
      .innerJoin(tables.optionGroups, eq(tables.optionGroups.id, tables.options.groupId))
      .where(and(eq(tables.options.id, optionId), eq(tables.options.organizationId, this.organizationId)));
    return o ?? null;
  }

  /** Options of a group that use ingredients, with their lines. */
  async optionIngredientsOfGroup(groupId: string) {
    return this.db
      .select({ optionId: optionIngredients.optionId, ingredientId: optionIngredients.ingredientId, quantity: optionIngredients.quantity })
      .from(optionIngredients)
      .innerJoin(tables.options, eq(tables.options.id, optionIngredients.optionId))
      .where(and(eq(optionIngredients.organizationId, this.organizationId), eq(tables.options.groupId, groupId)))
      .orderBy(asc(tables.options.sortOrder), asc(optionIngredients.sortOrder));
  }
}
