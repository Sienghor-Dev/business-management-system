import type { tables, DbExecutor } from '@bms/database';
import type { CreateProductInput } from '@bms/contracts';
import { BusinessRuleError, ForbiddenError, NotFoundError, currencyDecimals, dec, gt, round, secondCurrencyFor, toBusinessDate, toMoney, toQuantity } from '@bms/shared';
import { convertWith, lookupExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { audit, diff } from '../../../shared/audit';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { assertWithinLimit } from '../../tenancy/domain/limits';
import { StockOperationService } from '../../inventory/application/stock-operation-service';
import { parseProductCsv, toCsv, PRODUCT_CSV_COLUMNS, type CsvRowError } from '../domain/csv';
import { CatalogRepository } from '../infrastructure/catalog-repository';
import { ProductRepository, type ProductListFilter } from '../infrastructure/product-repository';
import { RecipeRepository } from '../infrastructure/recipe-repository';

type ProductPatch = Partial<Omit<CreateProductInput, 'initialStock' | 'initialStockLocationId' | 'initialUnitCost'>>;

export class ProductService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private catalog(db: DbExecutor) {
    return new CatalogRepository(db, this.orgId);
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new ProductRepository(db, this.orgId);
  }

  /**
   * A product is priced in the base currency or the business's other cash currency (Plan B4: a riel shop can
   * list imported goods in dollars). The till converts at the day's rate.
   */
  private priceCurrency(currency: string | undefined) {
    const base = this.scope.tenant.organization.baseCurrency;
    if (!currency || currency === base) return base;
    if (currency === secondCurrencyFor(base)) return currency;
    throw new BusinessRuleError(`Prices can be in ${[base, secondCurrencyFor(base)].filter(Boolean).join(' or ')}, not ${currency}`);
  }

  /** Purchase cost / valuation fields belong to Finance & Accounting. */
  private get showCosts() {
    return hasFeature(this.scope.tenant, 'finance.costing', 'read') && can(this.scope.tenant, 'costing.view');
  }
  private present<T extends { lastPurchaseCost?: string | null; stockValue?: string }>(p: T): T {
    if (this.showCosts) return p;
    const { lastPurchaseCost: _a, stockValue: _b, ...rest } = p;
    return rest as T;
  }

  async list(f: ProductListFilter) {
    const r = await this.repo().list(f);
    return { rows: r.rows.map((p) => this.present(p)), total: r.total };
  }

  async get(id: string) {
    const repo = this.repo();
    const p = await repo.findById(id);
    if (!p) throw new NotFoundError('Product');
    const [balances, variants] = await Promise.all([repo.balances(id), p.hasVariants ? repo.variants(id) : Promise.resolve([])]);
    const showCosts = this.showCosts;
    return {
      ...this.present({ ...p, stockValue: undefined as string | undefined }),
      balances: balances.map((b) => (showCosts ? b : { locationId: b.locationId, locationName: b.locationName, quantity: b.quantity })),
      variants: variants.map((v) => this.present(v)),
    };
  }

  private async validateRefs(tx: DbExecutor, input: ProductPatch) {
    if (input.categoryId) {
      if (!(await this.catalog(tx).findCategory(input.categoryId))) throw new NotFoundError('Category');
    }
    if (input.unitId) {
      if (!(await this.catalog(tx).findUnit(input.unitId))) throw new NotFoundError('Unit');
    }
    if (input.taxCodeId) {
      if (!hasFeature(this.scope.tenant, 'tax.engine')) throw new BusinessRuleError('Tax codes require the Tax Management module');
      if (!(await this.catalog(tx).taxCodeExists(input.taxCodeId))) throw new NotFoundError('Tax code');
    }
  }

  async create(input: CreateProductInput) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      assertWithinLimit(this.scope.tenant, 'products.max', await repo.count());
      await this.validateRefs(tx, input);
      if (input.parentId) throw new BusinessRuleError('Create variants through the product variants action');
      const isService = input.productType === 'service';
      const product = await repo.insert({
        name: input.name,
        sku: input.sku,
        barcode: input.barcode ?? null,
        description: input.description ?? null,
        categoryId: input.categoryId ?? null,
        unitId: input.unitId ?? null,
        productType: input.productType,
        sellingPrice: toMoney(input.sellingPrice),
        currency: this.priceCurrency(input.currency),
        trackInventory: isService ? false : input.trackInventory,
        forSale: input.forSale,
        minStock: toQuantity(input.minStock),
        taxCodeId: input.taxCodeId ?? null,
        createdBy: this.scope.tenant.userId,
      });
      await audit(tx, this.scope, { action: 'product.created', entityType: 'product', entityId: product.id, summary: `Product "${product.name}" (${product.sku}) created` });
      if (input.initialStock && gt(input.initialStock, 0)) {
        if (!product.trackInventory) throw new BusinessRuleError('Initial stock requires inventory tracking');
        await new StockOperationService(this.scope).postInTransaction(tx, {
          type: 'opening',
          locationId: input.initialStockLocationId,
          reason: 'Initial stock',
          reference: null,
          lines: [{ productId: product.id, quantity: input.initialStock, unitCost: input.initialUnitCost, note: null }],
        });
      }
      return this.present(product);
    });
  }

  async update(id: string, input: ProductPatch) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const before = await repo.findById(id);
      if (!before) throw new NotFoundError('Product');
      await this.validateRefs(tx, input);
      if (input.trackInventory === false && before.trackInventory) {
        const qty = await repo.onHand(id);
        if (!dec(qty).eq(0)) throw new BusinessRuleError('Bring stock to zero before disabling inventory tracking');
      }
      // A product made from a recipe has no stock of its own: its ingredients are taken when it sells.
      if (input.trackInventory === true && !before.trackInventory && input.productType !== 'service' && (await new RecipeRepository(tx, this.scope.tenant.organizationId).hasRecipe(id))) {
        throw new BusinessRuleError('This product is made from a recipe, so its ingredients are counted instead. Remove the recipe to track its own stock.');
      }
      if (input.productType === 'service' && before.productType === 'stock' && (await repo.hasMovements(id))) {
        throw new BusinessRuleError('Products with stock history cannot be converted to services');
      }
      const patch: Partial<typeof tables.products.$inferInsert> = {};
      for (const k of ['name', 'sku', 'barcode', 'description', 'categoryId', 'unitId', 'productType', 'trackInventory', 'forSale', 'taxCodeId'] as const) {
        if (input[k] !== undefined) (patch as Record<string, unknown>)[k] = input[k];
      }
      if (input.sellingPrice !== undefined) patch.sellingPrice = toMoney(input.sellingPrice);
      if (input.currency !== undefined && input.currency !== before.currency) {
        if (before.parentId) throw new BusinessRuleError('A variant is priced in its product’s currency; change the currency on the product');
        patch.currency = this.priceCurrency(input.currency);
        await this.repriceVariants(tx, id, before.currency, patch.currency);
      }
      if (input.minStock !== undefined) patch.minStock = toQuantity(input.minStock);
      if (patch.productType === 'service') patch.trackInventory = false;
      const row = await repo.update(id, patch);
      const changes = diff(before, patch);
      await audit(tx, this.scope, {
        action: changes.sellingPrice ? 'product.price_changed' : 'product.updated',
        entityType: 'product',
        entityId: id,
        summary: `Product "${row.name}" updated${changes.sellingPrice ? ` (price ${changes.sellingPrice.from} → ${changes.sellingPrice.to})` : ''}`,
        changes,
      });
      return this.present(row);
    });
  }

  /** Variants follow their product's price currency; their own prices are converted at today's rate. */
  private async repriceVariants(tx: DbExecutor, parentId: string, from: string, to: string) {
    const variants = await this.repo(tx).variants(parentId);
    if (!variants.length) return;
    const t = this.scope.tenant;
    const found = await lookupExchangeRate(tx, t.organizationId, from, to, toBusinessDate(new Date(), t.organization.timezone));
    if (!found) throw new BusinessRuleError(`Set today's ${from}/${to} rate first: the variants' prices are converted with it`);
    for (const v of variants) await this.repo(tx).update(v.id, { currency: to, sellingPrice: toMoney(round(convertWith(found, v.sellingPrice), currencyDecimals(to))) });
  }

  async setStatus(id: string, status: 'active' | 'inactive') {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const p = await repo.findById(id);
      if (!p) throw new NotFoundError('Product');
      const row = await repo.update(id, { status });
      if (p.hasVariants) {
        await repo.setVariantsStatus(id, status);
      }
      await audit(tx, this.scope, { action: status === 'active' ? 'product.activated' : 'product.deactivated', entityType: 'product', entityId: id, summary: `Product "${p.name}" ${status === 'active' ? 'reactivated' : 'deactivated'}` });
      return this.present(row);
    });
  }

  /** Turn a product into a variant parent and create its variants (each stocked and sold separately). */
  async createVariants(parentId: string, variants: { sku: string; barcode?: string | null; attributes: Record<string, string>; sellingPrice?: string }[]) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const parent = await repo.findById(parentId);
      if (!parent) throw new NotFoundError('Product');
      if (parent.parentId) throw new BusinessRuleError('A variant cannot have its own variants');
      if (parent.productType !== 'stock') throw new BusinessRuleError('Only stock products can have variants');
      if (!parent.hasVariants && (await repo.hasMovements(parentId))) {
        throw new BusinessRuleError('This product already has stock history. Create a new product to use variants.');
      }
      assertWithinLimit(this.scope.tenant, 'products.max', (await repo.count()) + variants.length - 1);
      await repo.update(parentId, { hasVariants: true });
      const created = [];
      for (const v of variants) {
        const label = Object.values(v.attributes).join(' / ');
        created.push(
          await repo.insert({
            parentId,
            name: `${parent.name} — ${label}`,
            sku: v.sku,
            barcode: v.barcode ?? null,
            description: parent.description,
            categoryId: parent.categoryId,
            unitId: parent.unitId,
            productType: 'stock',
            variantAttributes: v.attributes,
            sellingPrice: toMoney(v.sellingPrice ?? parent.sellingPrice),
            currency: parent.currency,
            trackInventory: parent.trackInventory,
            minStock: parent.minStock,
            taxCodeId: parent.taxCodeId,
            createdBy: this.scope.tenant.userId,
          }),
        );
      }
      await audit(tx, this.scope, { action: 'product.variants_created', entityType: 'product', entityId: parentId, summary: `${variants.length} variant(s) added to "${parent.name}"` });
      return created.map((p) => this.present(p));
    });
  }

  /** Validate (dryRun) or import products from CSV. Categories are created from "Parent > Child" paths. */
  async importCsv(csv: string, opts: { dryRun: boolean; updateExisting: boolean }) {
    const { rows, errors } = parseProductCsv(csv);
    if (opts.updateExisting && !can(this.scope.tenant, 'products.edit')) throw new ForbiddenError('Updating existing products requires products.edit');
    return this.scope.db.transaction(async (tx) => {
      const allErrors: CsvRowError[] = [...errors];
      const existing = await this.repo(tx).findBySkus(rows.map((r) => r.sku));
      const bySku = new Map(existing.map((e) => [e.sku.toLowerCase(), e]));
      const catalog = this.catalog(tx);
      const units = new Map((await catalog.units()).map((u) => [u.code, u.id]));
      for (const r of rows) {
        if (r.unit && !units.has(r.unit)) allErrors.push({ line: r.line, message: `unknown unit "${r.unit}"` });
        if (bySku.has(r.sku.toLowerCase()) && !opts.updateExisting) allErrors.push({ line: r.line, message: `sku "${r.sku}" already exists` });
        if (r.currency) {
          try {
            this.priceCurrency(r.currency);
          } catch (e) {
            allErrors.push({ line: r.line, message: (e as Error).message });
          }
        }
      }
      const toCreate = rows.filter((r) => !bySku.has(r.sku.toLowerCase())).length;
      const repo = this.repo(tx);
      const limit = this.scope.tenant.entitlements.limits['products.max'];
      if (limit !== undefined && limit !== null && (await repo.count()) + toCreate > limit) {
        allErrors.push({ line: 1, message: `Importing ${toCreate} new products would exceed your plan limit of ${limit}` });
      }
      allErrors.sort((a, b) => a.line - b.line);
      const summary = { total: rows.length + errors.length, valid: rows.length - new Set(allErrors.filter((e) => e.line > 1).map((e) => e.line)).size, create: toCreate, update: rows.length - toCreate, errors: allErrors };
      if (opts.dryRun || allErrors.length) return { ...summary, imported: false };

      const categoryCache = new Map<string, string>();
      const ensureCategory = async (path: string[]): Promise<string> => {
        let parentId: string | null = null;
        let key = '';
        for (const name of path) {
          key += `>${name.toLowerCase()}`;
          const cached = categoryCache.get(key);
          if (cached) {
            parentId = cached;
            continue;
          }
          let id: string | null = await catalog.findCategoryByName(name, parentId);
          if (!id) id = (await catalog.insertCategory({ name, parentId })).id;
          categoryCache.set(key, id!);
          parentId = id!;
        }
        return parentId!;
      };

      for (const r of rows) {
        const values = {
          name: r.name,
          barcode: r.barcode,
          description: r.description,
          categoryId: r.categoryPath ? await ensureCategory(r.categoryPath) : null,
          unitId: r.unit ? units.get(r.unit)! : null,
          productType: r.productType,
          sellingPrice: toMoney(r.sellingPrice),
          minStock: toQuantity(r.minStock),
          trackInventory: r.trackInventory,
          // An empty currency keeps an existing product's currency (base for new ones).
          ...(r.currency ? { currency: this.priceCurrency(r.currency) } : {}),
        };
        const ex = bySku.get(r.sku.toLowerCase());
        if (ex) await repo.update(ex.id, values);
        else await repo.insert({ currency: this.priceCurrency(undefined), ...values, sku: r.sku, createdBy: this.scope.tenant.userId });
      }
      await audit(tx, this.scope, { action: 'product.imported', entityType: 'product', summary: `CSV import: ${summary.create} created, ${summary.update} updated` });
      return { ...summary, imported: true };
    });
  }

  async exportCsv() {
    const r = await this.repo().list({ status: 'all', stock: 'all', includeVariantParents: false, order: 'asc', sort: 'name', limit: 100000, offset: 0 });
    return toCsv(
      [...PRODUCT_CSV_COLUMNS, 'status', 'on_hand'],
      r.rows.map((p) => [p.name, p.sku, p.barcode, p.categoryName, p.unitCode, p.sellingPrice, p.minStock, p.trackInventory ? 'yes' : 'no', p.productType, p.description, p.currency, p.status, p.onHand]),
    );
  }
}
