import { Hono } from 'hono';
import { z } from 'zod';
import {
  contributionVerificationSchema, contributionVersionSchema, incomeTaxExemptionSchema, incomeTaxProfileSchema, incomeTaxRuleSchema, incomeTaxSettlementSchema,
  isoDate, prepaymentCalculateSchema, prepaymentPaymentSchema, taxCodeSchema, taxProfileSchema, taxRateSchema, uuid,
} from '@bms/contracts';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { TaxService } from '../application/tax-service';
import { IncomeTaxService } from '../application/income-tax-service';

const idParam = z.object({ id: uuid });
const itax = (c: Parameters<typeof scopeOf>[0]) => new IncomeTaxService(scopeOf(c));

export const taxRoutes = new Hono<AppEnv>()
  .get('/finance/tax', requires('tax.view', 'tax.manage'), async (c) => ok(c, await new TaxService(scopeOf(c)).overview()))
  .put('/finance/tax/profile', requires('tax.manage'), validate('json', taxProfileSchema), async (c) => ok(c, await new TaxService(scopeOf(c)).updateProfile(c.req.valid('json'))))
  .post('/finance/tax/codes', requires('tax.manage'), validate('json', taxCodeSchema), async (c) => created(c, await new TaxService(scopeOf(c)).createCode(c.req.valid('json'))))
  .post('/finance/tax/codes/:id/rates', requires('tax.manage'), validate('param', z.object({ id: uuid })), validate('json', taxRateSchema), async (c) =>
    created(c, await new TaxService(scopeOf(c)).addRate(c.req.valid('param').id, c.req.valid('json'))),
  )
  // NSSF / contribution scheme versions (Phase 8, F-05 / F-11) — effective-dated, forward-only, audited.
  .post('/finance/tax/contributions/:code/versions', requires('tax.manage'), validate('param', z.object({ code: z.string().min(1).max(40) })), validate('json', contributionVersionSchema), async (c) =>
    created(c, await new TaxService(scopeOf(c)).addContributionVersion(c.req.valid('param').code, c.req.valid('json'))),
  )
  .post('/finance/tax/contributions/:id/verification', requires('tax.manage'), validate('param', idParam), validate('json', contributionVerificationSchema), async (c) =>
    ok(c, await new TaxService(scopeOf(c)).setContributionVerification(c.req.valid('param').id, c.req.valid('json'))),
  )
  // Prepayment of tax on income and annual settlement (Phase 8, F-13).
  .get('/finance/tax/income-tax', requires('tax.view', 'tax.manage'), async (c) => ok(c, await itax(c).overview()))
  .put('/finance/tax/income-tax/profile', requires('tax.manage'), validate('json', incomeTaxProfileSchema), async (c) => ok(c, await itax(c).updateProfile(c.req.valid('json'))))
  .post('/finance/tax/income-tax/rules', requires('tax.manage'), validate('json', incomeTaxRuleSchema), async (c) => created(c, await itax(c).addRule(c.req.valid('json'))))
  .post('/finance/tax/income-tax/exemptions', requires('tax.manage'), validate('json', incomeTaxExemptionSchema), async (c) => created(c, await itax(c).addExemption(c.req.valid('json'))))
  .post('/finance/tax/income-tax/prepayments', requires('tax.manage'), validate('json', prepaymentCalculateSchema), async (c) => ok(c, await itax(c).calculatePrepayment(c.req.valid('json').month)))
  .post('/finance/tax/income-tax/prepayments/:id/record', requires('tax.manage'), validate('param', idParam), validate('json', z.object({ postingDate: isoDate.optional() })), async (c) =>
    ok(c, await itax(c).recordPrepayment(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/finance/tax/income-tax/prepayments/:id/payment', requires('tax.manage'), validate('param', idParam), validate('json', prepaymentPaymentSchema), async (c) =>
    ok(c, await itax(c).payPrepayment(c.req.valid('param').id, c.req.valid('json'))),
  )
  .post('/finance/tax/income-tax/settlements', requires('tax.manage'), validate('json', incomeTaxSettlementSchema), async (c) => created(c, await itax(c).settleYear(c.req.valid('json'))));
