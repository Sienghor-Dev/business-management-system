import { Hono } from 'hono';
import { z } from 'zod';
import { taxCodeSchema, taxProfileSchema, taxRateSchema, uuid } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { TaxService } from '../application/tax-service';

export const taxRoutes = new Hono<AppEnv>()
  .get('/finance/tax', requires('tax.view', 'tax.manage'), async (c) => ok(c, await new TaxService(scopeOf(c)).overview()))
  .put('/finance/tax/profile', requires('tax.manage'), validate('json', taxProfileSchema), async (c) => ok(c, await new TaxService(scopeOf(c)).updateProfile(c.req.valid('json'))))
  .post('/finance/tax/codes', requires('tax.manage'), validate('json', taxCodeSchema), async (c) => created(c, await new TaxService(scopeOf(c)).createCode(c.req.valid('json'))))
  .post('/finance/tax/codes/:id/rates', requires('tax.manage'), validate('param', z.object({ id: uuid })), validate('json', taxRateSchema), async (c) =>
    created(c, await new TaxService(scopeOf(c)).addRate(c.req.valid('param').id, c.req.valid('json'))),
  );
