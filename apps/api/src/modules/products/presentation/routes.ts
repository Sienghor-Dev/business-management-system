import { Hono } from 'hono';
import { z } from 'zod';
import { attachOptionGroupSchema, categorySchema, createProductSchema, createVariantsSchema, csvImportSchema, optionGroupSchema, productListQuery, productOptionGroupsSchema, recipeSchema, optionIngredientsSchema, unitSchema, updateProductSchema, uuid, patchSchema } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { created, ok, offsetOf, pageMeta, paginated } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { CatalogService } from '../application/catalog-service';
import { OptionService } from '../application/option-service';
import { RecipeService } from '../application/recipe-service';
import { ProductService } from '../application/product-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const products = (c: C) => new ProductService(scopeOf(c));
const catalog = (c: C) => new CatalogService(scopeOf(c));
const itemOptions = (c: C) => new OptionService(scopeOf(c));
const optionsOn = requiresFeature('pos_advanced.options');
const recipes = (c: C) => new RecipeService(scopeOf(c));
const recipesOn = requiresFeature('pos_advanced.recipes');

export const productRoutes = new Hono<AppEnv>()
  .get('/categories', requires('products.view'), async (c) => ok(c, await catalog(c).listCategories()))
  .post('/categories', requires('categories.manage'), validate('json', categorySchema), async (c) => created(c, await catalog(c).createCategory(c.req.valid('json'))))
  .patch('/categories/:id', requires('categories.manage'), validate('param', idParam), validate('json', patchSchema(categorySchema)), async (c) =>
    ok(c, await catalog(c).updateCategory(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/units', requires('products.view'), async (c) => ok(c, await catalog(c).listUnits()))
  .post('/units', requires('categories.manage'), validate('json', unitSchema), async (c) => created(c, await catalog(c).createUnit(c.req.valid('json'))))
  .patch('/units/:id', requires('categories.manage'), validate('param', idParam), validate('json', patchSchema(unitSchema)), async (c) =>
    ok(c, await catalog(c).updateUnit(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/products', requires('products.view'), validate('query', productListQuery), async (c) => {
    const q = c.req.valid('query');
    const r = await products(c).list({ ...q, forSale: q.forSale === undefined ? undefined : q.forSale === 'true', limit: q.pageSize, offset: offsetOf(q.page, q.pageSize) });
    return paginated(c, r.rows, pageMeta(q.page, q.pageSize, r.total));
  })
  .get('/products/export', requires('products.view'), async (c) => {
    c.header('Content-Type', 'text/csv; charset=utf-8');
    c.header('Content-Disposition', 'attachment; filename="products.csv"');
    return c.body(await products(c).exportCsv());
  })
  .post('/products/import', requires('products.import'), validate('json', csvImportSchema), async (c) => {
    const { csv, ...opts } = c.req.valid('json');
    return ok(c, await products(c).importCsv(csv, opts));
  })
  .post('/products', requires('products.create'), validate('json', createProductSchema), async (c) => created(c, await products(c).create(c.req.valid('json'))))
  .get('/products/:id', requires('products.view'), validate('param', idParam), async (c) => ok(c, await products(c).get(c.req.valid('param').id)))
  .patch('/products/:id', requires('products.edit'), validate('param', idParam), validate('json', updateProductSchema), async (c) =>
    ok(c, await products(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/products/:id/variants', requires('products.create'), validate('param', idParam), validate('json', createVariantsSchema), async (c) =>
    created(c, await products(c).createVariants(c.req.valid('param').id, c.req.valid('json').variants)),
  )
  .post('/products/:id/deactivate', requires('products.deactivate'), validate('param', idParam), async (c) => ok(c, await products(c).setStatus(c.req.valid('param').id, 'inactive')))
  .post('/products/:id/activate', requires('products.deactivate'), validate('param', idParam), async (c) => ok(c, await products(c).setStatus(c.req.valid('param').id, 'active')))
  // Item options (Advanced POS): Size, Sugar, Toppings… offered on products at the till.
  .get('/option-groups', requires('products.view'), optionsOn, async (c) => ok(c, await itemOptions(c).list()))
  .get('/option-groups/till', requires('sales.create'), optionsOn, async (c) => ok(c, await itemOptions(c).forTill()))
  .post('/option-groups', requires('options.manage'), validate('json', optionGroupSchema), async (c) => created(c, await itemOptions(c).create(c.req.valid('json'))))
  .put('/option-groups/:id', requires('options.manage'), validate('param', idParam), validate('json', optionGroupSchema), async (c) =>
    ok(c, await itemOptions(c).update(c.req.valid('param').id, c.req.valid('json'))),
  )
  .delete('/option-groups/:id', requires('options.manage'), validate('param', idParam), async (c) => ok(c, await itemOptions(c).remove(c.req.valid('param').id)))
  .post('/option-groups/:id/attach', requires('options.manage'), validate('param', idParam), validate('json', attachOptionGroupSchema), async (c) =>
    ok(c, await itemOptions(c).attachToCategory(c.req.valid('param').id, c.req.valid('json').categoryId)),
  )
  // Recipes (Pro): the ingredients a product made to order uses, and what options add or take away.
  .get('/products/:id/recipe', requires('products.view'), recipesOn, validate('param', idParam), async (c) => ok(c, await recipes(c).get(c.req.valid('param').id)))
  .put('/products/:id/recipe', requires('recipes.manage'), validate('param', idParam), validate('json', recipeSchema), async (c) =>
    ok(c, await recipes(c).set(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/option-groups/:id/ingredients', requires('products.view'), recipesOn, validate('param', idParam), async (c) => ok(c, await recipes(c).forGroup(c.req.valid('param').id)))
  .put('/options/:id/ingredients', requires('recipes.manage'), validate('param', idParam), validate('json', optionIngredientsSchema), async (c) =>
    ok(c, await recipes(c).setForOption(c.req.valid('param').id, c.req.valid('json'))),
  )
  .get('/products/:id/option-groups', requires('products.view'), optionsOn, validate('param', idParam), async (c) => ok(c, await itemOptions(c).forProduct(c.req.valid('param').id)))
  .put('/products/:id/option-groups', requires('options.manage'), validate('param', idParam), validate('json', productOptionGroupsSchema), async (c) =>
    ok(c, await itemOptions(c).setForProduct(c.req.valid('param').id, c.req.valid('json').groupIds)),
  );
