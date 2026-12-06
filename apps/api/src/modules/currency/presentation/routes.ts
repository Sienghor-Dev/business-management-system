import { Hono } from 'hono';
import { z } from 'zod';
import { currencyCode, isoDate, rateString } from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { ExchangeRateService } from '../application/exchange-rate-service';

const rateInput = z.object({ fromCurrency: currencyCode, toCurrency: currencyCode, rate: rateString, rateDate: isoDate });
const svc = (c: Parameters<typeof scopeOf>[0]) => new ExchangeRateService(scopeOf(c));

export const currencyRoutes = new Hono<AppEnv>()
  .get('/exchange-rates', async (c) => ok(c, await svc(c).list()))
  .get('/exchange-rates/current', validate('query', z.object({ from: currencyCode, to: currencyCode.optional() })), async (c) => {
    const q = c.req.valid('query');
    return ok(c, await svc(c).current(q.from, q.to));
  })
  .get('/exchange-rates/today', async (c) => ok(c, await svc(c).today()))
  // Managers (who may give discounts) confirm the day's rate at the till; settings managers can set any rate.
  .post('/exchange-rates', requires('settings.manage', 'sales.discount'), validate('json', rateInput), async (c) => created(c, await svc(c).set(c.req.valid('json'))))
  .delete('/exchange-rates/:id', requires('settings.manage'), validate('param', z.object({ id: z.uuid() })), async (c) => {
    await svc(c).remove(c.req.valid('param').id);
    return ok(c, { deleted: true });
  });
