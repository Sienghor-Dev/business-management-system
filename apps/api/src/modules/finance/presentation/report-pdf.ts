import { sum } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { fmtQty, moneyFormatter } from '../../../shared/pdf/format';
import type { PdfColumn, PdfRow } from '../../../shared/pdf/pdf-report';
import { fmtDate, periodLabel, startReport } from '../../../shared/pdf/respond';
import type { FinancialReports } from '../infrastructure/financial-report-queries';
import type { LedgerQueries } from '../infrastructure/ledger-queries';

type Result<T extends (...a: never[]) => unknown> = Awaited<ReturnType<T>>;
type Section = { lines: { code: string; name: string; amount: string }[]; total: string };
const ACCOUNT_COLS: PdfColumn[] = [{ label: 'Code', width: 0.9 }, { label: 'Account', width: 5 }, { label: 'Amount', width: 1.8, align: 'right' }];
const DISCLAIMER = 'Prepared from the books in this system. Not an audited statement and not an official GDT filing.';

type Translated = { translation?: { currency: string; baseCurrency: string; method: 'average' | 'closing'; from: string; to: string; rate: string } };
function money(scope: ServiceScope, d?: Translated) {
  return moneyFormatter(d?.translation?.currency ?? scope.tenant.organization.baseCurrency);
}
/** "amounts in KHR", or for a translated statement the rate used and a reminder that the books are in the base currency. */
const inBase = (scope: ServiceScope, d?: Translated) => {
  const t = d?.translation;
  if (!t) return `amounts in ${scope.tenant.organization.baseCurrency}`;
  return `amounts in ${t.currency}, translated at the ${t.method === 'average' ? 'average' : 'closing'} rate 1 ${t.from} = ${Number(t.rate).toLocaleString('en-US', { maximumFractionDigits: 4 })} ${t.to} (books kept in ${t.baseCurrency})`;
};

function sectionRows(m: ReturnType<typeof money>, s: Section, totalLabel: string): PdfRow[] {
  return [...s.lines.map((l) => ({ cells: [l.code, l.name, m(l.amount)] })), { cells: ['', totalLabel, m(s.total)], style: 'subtotal' as const }];
}

export async function profitAndLossPdf(scope: ServiceScope, d: Result<FinancialReports['profitAndLoss']> & Translated) {
  const m = money(scope, d);
  const r = await startReport(scope, 'Profit & Loss', `${periodLabel(d.from, d.to)} · ${inBase(scope, d)}`, { disclaimer: DISCLAIMER });
  r.heading('Revenue').table(ACCOUNT_COLS, sectionRows(m, d.revenue, 'Total revenue'));
  r.heading('Cost of goods sold').table(ACCOUNT_COLS, sectionRows(m, d.cogs, 'Total cost of goods sold'));
  r.keyValues([[`Gross profit${d.grossMargin ? ` (${d.grossMargin}% margin)` : ''}`, m(d.grossProfit), 'total']]);
  r.heading('Operating expenses').table(ACCOUNT_COLS, sectionRows(m, d.expenses, 'Total operating expenses'));
  r.keyValues([['Operating profit', m(d.operatingProfit), 'subtotal']]);
  if (d.otherIncome.lines.length) r.heading('Other income').table(ACCOUNT_COLS, sectionRows(m, d.otherIncome, 'Total other income'));
  if (d.otherExpenses.lines.length) r.heading('Other expenses').table(ACCOUNT_COLS, sectionRows(m, d.otherExpenses, 'Total other expenses'));
  r.keyValues([['Net profit', m(d.netProfit), 'total']]);
  return r;
}

export async function balanceSheetPdf(scope: ServiceScope, d: Result<FinancialReports['balanceSheet']> & Translated & { translationRounding?: string }) {
  const m = money(scope, d);
  const r = await startReport(scope, 'Balance Sheet', `As of ${fmtDate(d.asOf)} · ${inBase(scope, d)}`, { disclaimer: DISCLAIMER });
  r.heading('Assets').table(ACCOUNT_COLS, sectionRows(m, d.assets, 'Total assets'));
  r.heading('Liabilities').table(ACCOUNT_COLS, sectionRows(m, d.liabilities, 'Total liabilities'));
  r.heading('Equity').table(ACCOUNT_COLS, [
    ...d.equity.lines.map((l) => ({ cells: [l.code, l.name, m(l.amount)] })),
    { cells: ['', 'Current period earnings (not yet closed)', m(d.equity.currentEarnings)] },
    ...(d.translationRounding && Number(d.translationRounding) ? [{ cells: ['', 'Rounding on translation', m(d.translationRounding)] }] : []),
    { cells: ['', 'Total equity', m(d.equity.total)], style: 'subtotal' },
  ]);
  r.keyValues([['Total liabilities and equity', m(d.totalLiabilitiesAndEquity), 'total']]);
  if (!d.balanced) r.paragraph('Warning: assets do not equal liabilities plus equity. Review the trial balance.', { muted: false });
  return r;
}

export async function cashFlowPdf(scope: ServiceScope, d: Result<FinancialReports['cashFlow']>) {
  const m = money(scope);
  const r = await startReport(scope, 'Cash Flow Statement', `${periodLabel(d.from, d.to)} · direct method · ${inBase(scope)}`, { disclaimer: DISCLAIMER });
  r.keyValues([
    ['Opening cash and bank', m(d.openingCash)],
    [`Operating activities (${d.operating.count} entries)`, m(d.operating.total)],
    [`Investing activities (${d.investing.count} entries)`, m(d.investing.total)],
    [`Financing activities (${d.financing.count} entries)`, m(d.financing.total)],
    ['Net change in cash', m(d.netChange), 'subtotal'],
    ['Closing cash and bank', m(d.closingCash), 'total'],
  ]);
  return r;
}

export async function trialBalancePdf(scope: ServiceScope, d: Result<LedgerQueries['trialBalance']>) {
  const m = money(scope);
  const r = await startReport(scope, 'Trial Balance', `${periodLabel(d.from, d.to)} · ${inBase(scope)}`, { landscape: true, disclaimer: DISCLAIMER });
  const z = { blankZero: true };
  r.table(
    [{ label: 'Code', width: 0.8 }, { label: 'Account', width: 3.6 }, { label: 'Opening Dr', width: 1.4, align: 'right' }, { label: 'Opening Cr', width: 1.4, align: 'right' }, { label: 'Period Dr', width: 1.4, align: 'right' }, { label: 'Period Cr', width: 1.4, align: 'right' }, { label: 'Closing Dr', width: 1.4, align: 'right' }, { label: 'Closing Cr', width: 1.4, align: 'right' }],
    [
      ...d.rows.map((x) => ({ cells: [x.code, x.name, m(x.openingDebit, z), m(x.openingCredit, z), m(x.periodDebit, z), m(x.periodCredit, z), m(x.closingDebit, z), m(x.closingCredit, z)] })),
      { cells: ['', 'Totals', '', '', m(d.totals.periodDebit), m(d.totals.periodCredit), m(d.totals.closingDebit), m(d.totals.closingCredit)], style: 'total' as const },
    ],
  );
  r.paragraph(d.balanced ? 'Debits equal credits.' : 'Warning: the trial balance does not balance.', { muted: d.balanced });
  return r;
}

export async function taxSummaryPdf(scope: ServiceScope, d: Result<FinancialReports['taxSummary']>) {
  const m = money(scope);
  const r = await startReport(scope, 'Tax Summary', `${periodLabel(d.from, d.to)} · ${inBase(scope)}`, {
    disclaimer: 'Working summary from the ledger to help prepare returns. It is not a GDT filing; verify with your tax adviser.',
  });
  r.heading('VAT by tax code').table(
    [{ label: 'Code', width: 1 }, { label: 'Tax code', width: 4 }, { label: 'Side', width: 1.4 }, { label: 'VAT', width: 1.8, align: 'right' }],
    d.vat.map((v) => ({ cells: [String(v.code), String(v.name), v.side === 'liability' ? 'Output' : 'Input', m(v.tax as string)] })),
  );
  r.keyValues([['Output VAT', m(d.outputVat)], ['Input VAT (recoverable)', m(d.inputVat)], ['Net VAT payable', m(d.netVatPayable), 'total']]);
  const labels: Record<string, string> = { withholding_tax_payable: 'Withholding tax', salary_tax_payable: 'Tax on salary', fringe_benefit_tax_payable: 'Fringe benefit tax', social_security_payable: 'NSSF contributions' };
  if (d.otherTaxes.length) r.heading('Other taxes and contributions withheld').keyValues(d.otherTaxes.map((t) => [labels[t.tax as string] ?? String(t.tax), m(t.amount as string)]));
  if (d.bases.length) {
    r.heading('VAT return bases (excluding VAT, net of refunds and returns)').table(
      [{ label: 'Side', width: 1.2 }, { label: 'Tax code', width: 3 }, { label: 'Treatment', width: 1.6 }, { label: 'Base', width: 1.8, align: 'right' }, { label: 'VAT', width: 1.6, align: 'right' }],
      d.bases.map((b) => ({ cells: [b.side === 'sales' ? 'Sales' : 'Purchases', String(b.name), String(b.treatment).replace(/_/g, ' '), m(b.base as string), m(b.tax as string)] })),
    );
    r.keyValues([['Sales turnover (all treatments)', m(d.turnover), 'total']]);
  }
  return r;
}

/** Column spec for the tabular reports: how each row key is labelled and formatted. */
export interface RowColumn { key: string; label: string; kind?: 'text' | 'money' | 'qty' | 'int'; width?: number }

export async function rowsPdf(scope: ServiceScope, title: string, subtitle: string, columns: RowColumn[], rows: Record<string, unknown>[], opts: { landscape?: boolean; totals?: string[] } = {}) {
  const m = money(scope);
  const fmt = (c: RowColumn, v: unknown) => (c.kind === 'money' ? m(v as string, { blankZero: true }) : c.kind === 'qty' ? fmtQty(v as string) : v === null || v === undefined ? '' : String(v));
  const r = await startReport(scope, title, `${subtitle} · ${inBase(scope)}`, { landscape: opts.landscape, disclaimer: DISCLAIMER });
  const body: PdfRow[] = rows.map((row) => ({ cells: columns.map((c) => fmt(c, row[c.key])) }));
  if (opts.totals?.length && rows.length) {
    const totals = columns.map((c, i) => {
      if (i === 0) return 'Total';
      if (!opts.totals!.includes(c.key)) return '';
      const total = sum(rows.map((row) => (row[c.key] as string | number | null) ?? '0'));
      return c.kind === 'money' ? m(total.toString()) : c.kind === 'qty' ? fmtQty(total.toString()) : total.toString();
    });
    body.push({ cells: totals, style: 'total' });
  }
  r.table(columns.map((c) => ({ label: c.label, width: c.width ?? (c.kind === 'text' || !c.kind ? 3 : 1.6), align: c.kind && c.kind !== 'text' ? 'right' : 'left' })), body);
  return r;
}
