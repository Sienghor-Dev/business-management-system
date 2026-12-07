import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { FinanceSettingsService } from '../application/finance-settings-service';
import { RevaluationService } from '../application/revaluation-service';
import { agingQuery, closePeriodSchema, financeSettingsSchema, fxRevaluationSchema, inventoryRevaluationSchema, openingBalanceSchema, periodRangeQuery, postOpeningBalanceSchema, reopenPeriodSchema, uuid } from '@bms/contracts';
import { toBusinessDate } from '@bms/shared';
import type { AppEnv } from '../../../config/env';
import { requires, requiresFeature, scopeOf } from '../../../middleware/tenant';
import { respondRows } from '../../../shared/csv-response';
import { periodLabel, fmtDate, respondPdf } from '../../../shared/pdf/respond';
import { balanceSheetPdf, cashFlowPdf, profitAndLossPdf, rowsPdf, taxSummaryPdf, type RowColumn } from './report-pdf';
import { created, ok } from '../../../shared/response';
import { validate } from '../../../shared/validation';
import { OpeningBalanceService } from '../application/opening-balance-service';
import { PeriodService } from '../application/period-service';
import { FxRevaluationService } from '../application/fx-revaluation-service';
import { FinancialReports } from '../infrastructure/financial-report-queries';
import { ReportTranslation, type TranslationInfo } from '../application/report-translation';
import { translateBalanceSheet, translateProfitAndLoss } from '../domain/translation';

const idParam = z.object({ id: uuid });
type C = Context<AppEnv>;
const today = (c: C) => toBusinessDate(new Date(), c.get('tenant').organization.timezone);
const monthStart = (d: string) => `${d.slice(0, 7)}-01`;
const reports = (c: C) => new FinancialReports(scopeOf(c));

/** Tabular report as JSON, CSV or PDF. */
async function table(c: C, name: string, format: 'json' | 'csv' | 'pdf', rows: Record<string, unknown>[], pdf: { title: string; subtitle: string; columns: RowColumn[]; totals?: string[]; landscape?: boolean }) {
  if (format === 'pdf') return respondPdf(c, name, await rowsPdf(scopeOf(c), pdf.title, pdf.subtitle, pdf.columns, rows, pdf));
  return respondRows(c, name, format, rows);
}
const AGING: RowColumn[] = [{ key: 'current', label: 'Current', kind: 'money' }, { key: 'd1_30', label: '1–30 days', kind: 'money' }, { key: 'd31_60', label: '31–60', kind: 'money' }, { key: 'd61_90', label: '61–90', kind: 'money' }, { key: 'over_90', label: 'Over 90', kind: 'money' }, { key: 'total', label: 'Total', kind: 'money' }];
const AGING_TOTALS = ['current', 'd1_30', 'd31_60', 'd61_90', 'over_90', 'total'];

export const closingRoutes = new Hono<AppEnv>()
  .get('/finance/settings', requires('accounts.view'), async (c) => ok(c, await new FinanceSettingsService(scopeOf(c)).get()))
  .patch('/finance/settings', requires('accounts.manage'), validate('json', financeSettingsSchema), async (c) => ok(c, await new FinanceSettingsService(scopeOf(c)).update(c.req.valid('json'))))
  .get('/finance/opening-balances', requires('opening_balances.manage', 'accounts.view'), async (c) => ok(c, await new OpeningBalanceService(scopeOf(c)).get()))
  .put('/finance/opening-balances', requires('opening_balances.manage'), validate('json', openingBalanceSchema), async (c) => ok(c, await new OpeningBalanceService(scopeOf(c)).save(c.req.valid('json'))))
  .post('/finance/opening-balances/post', requires('opening_balances.manage'), validate('json', postOpeningBalanceSchema), async (c) => ok(c, await new OpeningBalanceService(scopeOf(c)).post(c.req.valid('json'))))
  .get('/finance/periods', requires('periods.close', 'accounts.view'), async (c) => ok(c, await new PeriodService(scopeOf(c)).list()))
  /** Stock on hand with no cost (its sales post no COGS): drives the warning on Finance pages. */
  .get('/finance/inventory/uncosted', requires('accounts.view', 'opening_balances.manage', 'periods.close', 'costing.view'), validate('query', z.object({ limit: z.coerce.number().int().min(1).max(500).default(20) })), async (c) =>
    ok(c, await new PeriodService(scopeOf(c)).uncostedStock(c.req.valid('query').limit)),
  )
  .get('/finance/periods/:id/checklist', requires('periods.close'), validate('param', idParam), async (c) => ok(c, await new PeriodService(scopeOf(c)).checklist(c.req.valid('param').id)))
  .post('/finance/periods/:id/close', requires('periods.close'), validate('param', idParam), validate('json', closePeriodSchema), async (c) => ok(c, await new PeriodService(scopeOf(c)).close(c.req.valid('param').id, c.req.valid('json').acknowledgeWarnings)))
  .post('/finance/periods/:id/reopen', requires('periods.reopen'), validate('param', idParam), validate('json', reopenPeriodSchema), async (c) => ok(c, await new PeriodService(scopeOf(c)).reopen(c.req.valid('param').id, c.req.valid('json').reason)))
  // B5: month-end revaluation of foreign-currency balances.
  .get('/finance/periods/:id/fx-revaluation', requires('periods.close', 'accounts.view'), validate('param', idParam), async (c) => ok(c, await new FxRevaluationService(scopeOf(c)).preview(c.req.valid('param').id)))
  .post('/finance/periods/:id/fx-revaluation/preview', requires('periods.close'), validate('param', idParam), validate('json', fxRevaluationSchema), async (c) =>
    ok(c, await new FxRevaluationService(scopeOf(c)).preview(c.req.valid('param').id, c.req.valid('json').rates)),
  )
  .post('/finance/periods/:id/fx-revaluation', requires('periods.close'), validate('param', idParam), validate('json', fxRevaluationSchema), async (c) =>
    created(c, await new FxRevaluationService(scopeOf(c)).post(c.req.valid('param').id, c.req.valid('json').rates)),
  )
  .post('/finance/inventory/revalue', requires('costing.manage'), validate('json', inventoryRevaluationSchema), async (c) => created(c, await new RevaluationService(scopeOf(c)).revalue(c.req.valid('json'))))
  // Financial statements & reports (?format=csv|pdf)
  .get('/finance/reports/profit-and-loss', requires('finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const from = q.from ?? `${to.slice(0, 4)}-01-01`;
    let data: Awaited<ReturnType<FinancialReports['profitAndLoss']>> & { translation?: TranslationInfo } = await reports(c).profitAndLoss(from, to);
    // B6: shown in the other currency at the period's average rate (display only).
    const tr = new ReportTranslation(scopeOf(c));
    const display = tr.target(q.displayCurrency);
    if (display) {
      const t = await tr.average(display, from, to);
      data = { ...translateProfitAndLoss(data, t.convert), translation: t.info };
    }
    return q.format === 'pdf' ? respondPdf(c, `profit-and-loss-${to}`, await profitAndLossPdf(scopeOf(c), data)) : ok(c, data);
  })
  .get('/finance/reports/balance-sheet', requires('finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    let data: Awaited<ReturnType<FinancialReports['balanceSheet']>> & { translation?: TranslationInfo; translationRounding?: string } = await reports(c).balanceSheet(q.asOf ?? q.to ?? today(c));
    // B6: shown in the other currency at the closing rate (display only).
    const tr = new ReportTranslation(scopeOf(c));
    const display = tr.target(q.displayCurrency);
    if (display) {
      const t = await tr.closing(display, data.asOf);
      data = { ...translateBalanceSheet(data, t.convert), translation: t.info };
    }
    return q.format === 'pdf' ? respondPdf(c, `balance-sheet-${data.asOf}`, await balanceSheetPdf(scopeOf(c), data)) : ok(c, data);
  })
  .get('/finance/reports/cash-flow', requires('finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const data = await reports(c).cashFlow(q.from ?? monthStart(to), to);
    return q.format === 'pdf' ? respondPdf(c, `cash-flow-${to}`, await cashFlowPdf(scopeOf(c), data)) : ok(c, data);
  })
  // customers.view now belongs to CRM (Free plan): the aging report itself still needs Finance receivables.
  .get('/finance/reports/receivables-aging', requiresFeature('finance.receivables'), requires('finance_reports.view', 'customers.view'), validate('query', agingQuery), async (c) => {
    const q = c.req.valid('query');
    const asOf = q.asOf ?? today(c);
    return table(c, 'ar-aging', q.format, await reports(c).receivablesAging(asOf, q.allocation), { title: 'Accounts Receivable Aging', subtitle: `As of ${fmtDate(asOf)}`, columns: [{ key: 'customer', label: 'Customer', width: 3 }, ...AGING], totals: AGING_TOTALS, landscape: true });
  })
  .get('/finance/reports/payables-aging', requires('finance_reports.view'), validate('query', agingQuery), async (c) => {
    const q = c.req.valid('query');
    const asOf = q.asOf ?? today(c);
    return table(c, 'ap-aging', q.format, await reports(c).payablesAging(asOf, q.allocation), { title: 'Accounts Payable Aging', subtitle: `As of ${fmtDate(asOf)}`, columns: [{ key: 'supplier', label: 'Supplier', width: 3 }, ...AGING], totals: AGING_TOTALS, landscape: true });
  })
  .get('/finance/reports/inventory-valuation', requires('finance_reports.view', 'costing.view'), validate('query', periodRangeQuery.extend({ locationId: uuid.optional() })), async (c) => {
    const q = c.req.valid('query');
    return table(c, 'inventory-valuation', q.format, await reports(c).inventoryValuation(q.locationId), {
      title: 'Inventory Valuation', subtitle: `As of ${fmtDate(today(c))} · moving weighted average`, landscape: true, totals: ['value'],
      columns: [{ key: 'sku', label: 'SKU', width: 1.4 }, { key: 'name', label: 'Product', width: 3.2 }, { key: 'category', label: 'Category', width: 1.8 }, { key: 'quantity', label: 'Quantity', kind: 'qty' }, { key: 'average_cost', label: 'Average cost', kind: 'money' }, { key: 'value', label: 'Value', kind: 'money' }, { key: 'selling_price', label: 'Selling price', kind: 'money' }, { key: 'price_currency', label: 'Price in', width: 0.8 }],
    });
  })
  .get('/finance/reports/expenses', requires('finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const from = q.from ?? monthStart(to);
    return table(c, 'expense-breakdown', q.format, await reports(c).expenseBreakdown(from, to), {
      title: 'Expense Breakdown', subtitle: periodLabel(from, to), totals: ['amount', 'entries'],
      columns: [{ key: 'code', label: 'Code', width: 0.9 }, { key: 'account', label: 'Account', width: 4 }, { key: 'entries', label: 'Entries', kind: 'int', width: 1 }, { key: 'amount', label: 'Amount', kind: 'money' }],
    });
  })
  .get('/finance/reports/product-profitability', requires('finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const from = q.from ?? monthStart(to);
    return table(c, 'product-profitability', q.format, await reports(c).productProfitability(from, to), {
      title: 'Product Profitability', subtitle: periodLabel(from, to), landscape: true, totals: ['revenue', 'cogs', 'gross_profit'],
      columns: [{ key: 'sku', label: 'SKU', width: 1.4 }, { key: 'name', label: 'Product', width: 3.5 }, { key: 'quantity', label: 'Quantity', kind: 'qty' }, { key: 'revenue', label: 'Revenue', kind: 'money' }, { key: 'cogs', label: 'Cost of sales', kind: 'money' }, { key: 'gross_profit', label: 'Gross profit', kind: 'money' }],
    });
  })
  .get('/finance/reports/purchases', requires('finance_reports.view', 'purchases.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const from = q.from ?? monthStart(to);
    return table(c, 'purchases', q.format, await reports(c).purchaseReport(from, to), {
      title: 'Purchase Report', subtitle: periodLabel(from, to), landscape: true, totals: ['bills', 'total', 'tax', 'paid', 'outstanding'],
      columns: [{ key: 'supplier', label: 'Supplier', width: 3.5 }, { key: 'bills', label: 'Bills', kind: 'int', width: 0.9 }, { key: 'total', label: 'Total', kind: 'money' }, { key: 'tax', label: 'VAT', kind: 'money' }, { key: 'paid', label: 'Paid', kind: 'money' }, { key: 'outstanding', label: 'Outstanding', kind: 'money' }],
    });
  })
  .get('/finance/reports/tax-summary', requires('tax_reports.view', 'finance_reports.view'), validate('query', periodRangeQuery), async (c) => {
    const q = c.req.valid('query');
    const to = q.to ?? today(c);
    const data = await reports(c).taxSummary(q.from ?? monthStart(to), to);
    return q.format === 'pdf' ? respondPdf(c, `tax-summary-${to}`, await taxSummaryPdf(scopeOf(c), data)) : ok(c, data);
  });
