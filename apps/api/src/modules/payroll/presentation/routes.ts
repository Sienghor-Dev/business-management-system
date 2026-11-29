import { Hono } from 'hono';
import { z } from 'zod';
import { compensationSchema, employeeLoanSchema, employeeSchema, isoDate, payComponentSchema, payPayrollSchema, payrollInputsSchema, payrollRunSchema, recurringComponentSchema, updateEmployeeSchema, uuid } from '@bms/contracts';
import { toBusinessDate } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, scopeOf } from '../../../middleware/tenant';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { EmployeeService } from '../application/employee-service';
import { respondPdf } from '../../../shared/pdf/respond';
import { payrollSummaryPdf, payslipPdf } from './payroll-pdf';
import { PayrollRunService } from '../application/payroll-run-service';

const idParam = z.object({ id: uuid });
type C = Parameters<typeof scopeOf>[0];
const employees = (c: C) => new EmployeeService(scopeOf(c));
const runs = (c: C) => new PayrollRunService(scopeOf(c));

export const payrollRoutes = new Hono<AppEnv>()
  .get('/payroll/employees', requires('employees.view'), async (c) => ok(c, await employees(c).list()))
  .post('/payroll/employees', requires('employees.manage'), validate('json', employeeSchema), async (c) => created(c, await employees(c).create(c.req.valid('json'))))
  .get('/payroll/employees/:id', requires('employees.view'), validate('param', idParam), async (c) => ok(c, await employees(c).get(c.req.valid('param').id)))
  .patch('/payroll/employees/:id', requires('employees.manage'), validate('param', idParam), validate('json', updateEmployeeSchema), async (c) => ok(c, await employees(c).update(c.req.valid('param').id, c.req.valid('json'))))
  .post('/payroll/employees/:id/compensation', requires('employees.manage'), validate('param', idParam), validate('json', compensationSchema), async (c) => ok(c, await employees(c).addCompensation(c.req.valid('param').id, c.req.valid('json'))))
  .post('/payroll/employees/:id/components', requires('employees.manage'), validate('param', idParam), validate('json', recurringComponentSchema), async (c) => ok(c, await employees(c).addRecurringComponent(c.req.valid('param').id, c.req.valid('json'))))
  .get('/payroll/components', requires('employees.view', 'payroll.view'), async (c) => ok(c, await employees(c).components()))
  .post('/payroll/components', requires('employees.manage'), validate('json', payComponentSchema), async (c) => created(c, await employees(c).saveComponent(c.req.valid('json'))))
  .put('/payroll/components/:id', requires('employees.manage'), validate('param', idParam), validate('json', payComponentSchema), async (c) => ok(c, await employees(c).saveComponent(c.req.valid('json'), c.req.valid('param').id)))
  .post('/payroll/loans', requires('payroll.pay'), validate('json', employeeLoanSchema), async (c) => created(c, await employees(c).disburseLoan(c.req.valid('json'))))
  .get('/payroll/runs', requires('payroll.view'), async (c) => ok(c, await runs(c).list()))
  .post('/payroll/runs', requires('payroll.manage'), validate('json', payrollRunSchema), async (c) => created(c, await runs(c).create(c.req.valid('json'))))
  .get('/payroll/runs/:id', requires('payroll.view'), validate('param', idParam), async (c) => ok(c, await runs(c).get(c.req.valid('param').id)))
  .put('/payroll/runs/:id/inputs', requires('payroll.manage'), validate('param', idParam), validate('json', payrollInputsSchema), async (c) => ok(c, await runs(c).saveInputs(c.req.valid('param').id, c.req.valid('json').inputs)))
  .post('/payroll/runs/:id/calculate', requires('payroll.manage'), validate('param', idParam), async (c) => ok(c, await runs(c).calculate(c.req.valid('param').id)))
  .post('/payroll/runs/:id/approve', requires('payroll.approve'), validate('param', idParam), async (c) => ok(c, await runs(c).approve(c.req.valid('param').id)))
  .post('/payroll/runs/:id/pay', requires('payroll.pay'), validate('param', idParam), validate('json', payPayrollSchema), async (c) => ok(c, await runs(c).pay(c.req.valid('param').id, c.req.valid('json'))))
  .post('/payroll/runs/:id/cancel', requires('payroll.manage'), validate('param', idParam), async (c) => ok(c, await runs(c).cancel(c.req.valid('param').id)))
  .get('/payroll/runs/:id/payslips/:payslipId', requires('payroll.view'), validate('param', z.object({ id: uuid, payslipId: uuid })), validate('query', z.object({ format: z.enum(['json', 'pdf']).default('json') })), async (c) => {
    const p = c.req.valid('param');
    const slip = await runs(c).payslip(p.id, p.payslipId);
    return c.req.valid('query').format === 'pdf' ? respondPdf(c, `payslip-${slip.payslipNo}`, await payslipPdf(scopeOf(c), slip)) : ok(c, slip);
  })
  .get('/payroll/summary', requires('payroll.view', 'finance_reports.view'), validate('query', z.object({ from: isoDate.optional(), to: isoDate.optional(), format: z.enum(['json', 'pdf']).default('json') })), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? toBusinessDate(new Date(), c.get('tenant').organization.timezone);
    const from = q.from ?? `${to.slice(0, 4)}-01-01`;
    const rows = await runs(c).summary(from, to);
    return q.format === 'pdf' ? respondPdf(c, `payroll-summary-${to}`, await payrollSummaryPdf(scopeOf(c), from, to, rows)) : ok(c, rows);
  });
