import { Hono } from 'hono';
import { changeBaseCurrencySchema, currencyCode, locationSchema, onboardingSchema, organizationSettingsSchema, themeSchema, updateOrganizationSchema, uuid, patchSchema } from '@bms/contracts';
import { z } from 'zod';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { OrganizationService } from '../application/organization-service';

const svc = (c: Parameters<typeof scopeOf>[0]) => new OrganizationService(scopeOf(c));
const idParam = z.object({ id: uuid });

export const tenancyRoutes = new Hono<AppEnv>()
  .get('/organization', requires('settings.view', 'settings.manage'), async (c) => ok(c, await svc(c).getProfile()))
  .post('/organization/onboarding', requires('settings.manage'), validate('json', onboardingSchema), async (c) =>
    ok(c, await svc(c).completeOnboarding(c.req.valid('json'))),
  )
  .patch('/organization', requires('settings.manage'), validate('json', updateOrganizationSchema), async (c) =>
    ok(c, await svc(c).updateProfile(c.req.valid('json'))),
  )
  /** Base currency: preview what a switch converts (or why it is locked), then switch with a rate. */
  .get('/organization/base-currency/preview', requires('settings.manage'), validate('query', z.object({ currency: currencyCode })), async (c) =>
    ok(c, await svc(c).baseCurrencyPreview(c.req.valid('query').currency)),
  )
  .post('/organization/base-currency', requires('settings.manage'), validate('json', changeBaseCurrencySchema), async (c) =>
    ok(c, await svc(c).changeBaseCurrency(c.req.valid('json'))),
  )
  .patch('/organization/settings', requires('settings.manage', 'stock.settings'), validate('json', organizationSettingsSchema), async (c) =>
    ok(c, await svc(c).updateSettings(c.req.valid('json'))),
  )
  .put('/organization/theme', requires('settings.manage'), validate('json', themeSchema), async (c) => ok(c, await svc(c).updateTheme(c.req.valid('json'))))
  .get('/locations', async (c) => ok(c, await svc(c).listLocations()))
  .post('/locations', requires('locations.manage'), validate('json', locationSchema), async (c) => created(c, await svc(c).createLocation(c.req.valid('json'))))
  .patch('/locations/:id', requires('locations.manage'), validate('param', idParam), validate('json', patchSchema(locationSchema)), async (c) =>
    ok(c, await svc(c).updateLocation(c.req.valid('param').id, c.req.valid('json'))),
  );
