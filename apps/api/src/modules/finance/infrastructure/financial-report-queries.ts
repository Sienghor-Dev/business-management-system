import { sql } from 'drizzle-orm';
import { dec, neg, sum, toMoney } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';

type Row = Record<string, string | number | null>;
const SECTION_ORDER = ['revenue', 'cogs', 'expense', 'other_income', 'other_expense'] as const;

/** Financial statements and operational finance reports — always from posted journal lines. */
/** How payments are matched to charges in the aging reports (Phase 8). FIFO is the default policy. */
export type AgingAllocation = 'fifo' | 'explicit';

export class FinancialReports {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  private async net(from: string | null, to: string, opts: { excludeClosing: boolean }) {
    return rowsOf<{ id: string; code: string; name: string; account_type: string; subtype: string | null; net: string }>(
      await this.scope.db.execute(sql`
        SELECT a.id, a.code, a.name, a.account_type, a.subtype, sum(l.debit - l.credit)::text AS net
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id
        WHERE a.organization_id = ${this.orgId} AND l.entry_date <= ${to} ${from ? sql`AND l.entry_date >= ${from}` : sql``}
          ${opts.excludeClosing ? sql`AND e.entry_type <> 'closing'` : sql``}
        GROUP BY a.id HAVING sum(l.debit - l.credit) <> 0 ORDER BY a.code`),
    );
  }

  async profitAndLoss(from: string, to: string) {
    const rows = (await this.net(from, to, { excludeClosing: true })).filter((r) => (SECTION_ORDER as readonly string[]).includes(r.account_type));
    // Income sections are shown positive (credit balance), cost sections positive (debit balance).
    const section = (type: string) => {
      const income = type === 'revenue' || type === 'other_income';
      const lines = rows.filter((r) => r.account_type === type).map((r) => ({ accountId: r.id, code: r.code, name: r.name, amount: toMoney(income ? neg(r.net) : r.net) }));
      return { lines, total: toMoney(sum(lines.map((l) => l.amount))) };
    };
    const revenue = section('revenue');
    const cogs = section('cogs');
    const expenses = section('expense');
    const otherIncome = section('other_income');
    const otherExpenses = section('other_expense');
    const grossProfit = dec(revenue.total).minus(cogs.total);
    const operatingProfit = grossProfit.minus(expenses.total);
    const netProfit = operatingProfit.plus(otherIncome.total).minus(otherExpenses.total);
    return {
      from, to, revenue, cogs, grossProfit: toMoney(grossProfit), grossMargin: dec(revenue.total).eq(0) ? null : grossProfit.div(revenue.total).times(100).toFixed(1),
      expenses, operatingProfit: toMoney(operatingProfit), otherIncome, otherExpenses, netProfit: toMoney(netProfit),
    };
  }

  async balanceSheet(asOf: string) {
    const rows = await this.net(null, asOf, { excludeClosing: false });
    const pick = (type: string, sign: 1 | -1) => {
      const lines = rows.filter((r) => r.account_type === type).map((r) => ({ accountId: r.id, code: r.code, name: r.name, amount: toMoney(dec(r.net).times(sign)) }));
      return { lines, total: toMoney(sum(lines.map((l) => l.amount))) };
    };
    const assets = pick('asset', 1);
    const liabilities = pick('liability', -1);
    const equity = pick('equity', -1);
    // Profit not yet closed to retained earnings.
    const unclosed = neg(sum(rows.filter((r) => (SECTION_ORDER as readonly string[]).includes(r.account_type)).map((r) => r.net)));
    const totalEquity = dec(equity.total).plus(unclosed);
    const totalLE = dec(liabilities.total).plus(totalEquity);
    return {
      asOf, assets, liabilities, equity: { ...equity, currentEarnings: toMoney(unclosed), total: toMoney(totalEquity) },
      totalLiabilitiesAndEquity: toMoney(totalLE), balanced: dec(assets.total).eq(totalLE),
    };
  }

  /** Direct-method cash flow: each entry's net cash movement is classified by its dominant counterpart account. */
  async cashFlow(from: string, to: string) {
    const rows = rowsOf<{ entry_id: string; description: string; cash: string; counterpart_type: string | null; counterpart_subtype: string | null }>(
      await this.scope.db.execute(sql`
        WITH cash_accts AS (SELECT ledger_account_id AS id FROM cash_accounts WHERE organization_id = ${this.orgId}
                            UNION SELECT a.id FROM accounts a WHERE a.organization_id = ${this.orgId} AND a.subtype IN ('cash', 'bank', 'clearing')),
        moves AS (
          SELECT e.id AS entry_id, e.description, sum(l.debit - l.credit) AS cash
          FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
          WHERE l.organization_id = ${this.orgId} AND l.account_id IN (SELECT id FROM cash_accts) AND l.entry_date BETWEEN ${from} AND ${to}
          GROUP BY e.id, e.description HAVING sum(l.debit - l.credit) <> 0
        )
        SELECT m.entry_id, m.description, m.cash::text AS cash,
               (SELECT a.account_type FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = m.entry_id AND l.account_id NOT IN (SELECT id FROM cash_accts) ORDER BY abs(l.debit - l.credit) DESC LIMIT 1) AS counterpart_type,
               (SELECT a.subtype FROM journal_lines l JOIN accounts a ON a.id = l.account_id WHERE l.entry_id = m.entry_id AND l.account_id NOT IN (SELECT id FROM cash_accts) ORDER BY abs(l.debit - l.credit) DESC LIMIT 1) AS counterpart_subtype
        FROM moves m`),
    );
    const classify = (type: string | null, subtype: string | null) => (subtype === 'fixed_asset' ? 'investing' : type === 'equity' || subtype === 'loan' ? 'financing' : 'operating');
    const groups = { operating: [] as Row[], investing: [] as Row[], financing: [] as Row[] };
    for (const r of rows) groups[classify(r.counterpart_type, r.counterpart_subtype) as keyof typeof groups].push({ description: r.description, amount: toMoney(r.cash) });
    const total = (g: Row[]) => toMoney(sum(g.map((x) => x.amount as string)));
    const [opening] = rowsOf<{ v: string }>(
      await this.scope.db.execute(sql`SELECT coalesce(sum(l.debit - l.credit), 0)::text AS v FROM journal_lines l JOIN accounts a ON a.id = l.account_id
        WHERE a.organization_id = ${this.orgId} AND (a.subtype IN ('cash', 'bank', 'clearing') OR a.id IN (SELECT ledger_account_id FROM cash_accounts WHERE organization_id = ${this.orgId})) AND l.entry_date < ${from}`),
    );
    const net = sum([total(groups.operating), total(groups.investing), total(groups.financing)]);
    return {
      from, to, openingCash: toMoney(opening!.v),
      operating: { total: total(groups.operating), count: groups.operating.length },
      investing: { total: total(groups.investing), count: groups.investing.length },
      financing: { total: total(groups.financing), count: groups.financing.length },
      netChange: toMoney(net), closingCash: toMoney(dec(opening!.v).plus(net)),
    };
  }

  /**
   * Aging from the general ledger as of a date (audit F-10): posted lines on receivable/payable
   * accounts up to `asOf`, per party. A party's balance is assumed to consist of its most recent
   * charges (payments settle the oldest first), each aged from its due date. Opening balances and
   * manual journals with a party are included, lines without a party appear as "Unassigned", and
   * the report total always equals the control account balance on that date.
   *
   * Allocation policy (Phase 8): 'fifo' (default) as above. 'explicit' first nets every document with
   * the payments, refunds and returns recorded against it (a customer payment settles its sale; a bill
   * payment its purchase or expense; a refund its sale; a purchase return its purchase), then applies
   * FIFO only to what is not linked to a document (manual journals, opening balances, over-payments).
   * Either way the total equals the control account on `asOf`.
   */
  private async ledgerAging(asOf: string, side: 'receivable' | 'payable', allocation: AgingAllocation = 'fifo') {
    const sign = side === 'receivable' ? sql`(jl.debit - jl.credit)` : sql`(jl.credit - jl.debit)`;
    const due =
      side === 'receivable'
        ? sql`jl.entry_date + coalesce(c.payment_terms_days, 0)`
        : sql`coalesce(pu.due_date, ex.due_date, jl.entry_date + coalesce(su.payment_terms_days, 0))`;
    const joins =
      side === 'receivable'
        ? sql`LEFT JOIN customers c ON c.id = jl.party_id AND jl.party_type = 'customer' AND c.organization_id = jl.organization_id`
        : sql`LEFT JOIN suppliers su ON su.id = jl.party_id AND jl.party_type = 'supplier' AND su.organization_id = jl.organization_id
              LEFT JOIN purchases pu ON je.source_type = 'purchase' AND pu.id = je.source_id AND pu.organization_id = je.organization_id
              LEFT JOIN expenses ex ON je.source_type = 'expense' AND ex.id = je.source_id AND ex.organization_id = je.organization_id`;
    const name = side === 'receivable' ? sql`c.name` : sql`su.name`;
    // The document a ledger line belongs to (explicit allocation); NULL = unallocated.
    const doc =
      allocation === 'fifo'
        ? sql`NULL::text`
        : side === 'receivable'
          ? sql`CASE je.source_type
                  WHEN 'sale' THEN 'sale:' || je.source_id
                  WHEN 'customer_payment' THEN (SELECT 'sale:' || cp.sale_id FROM customer_payments cp WHERE cp.id = je.source_id AND cp.organization_id = je.organization_id)
                  WHEN 'refund' THEN (SELECT 'sale:' || sr.sale_id FROM sale_refunds sr WHERE sr.id = je.source_id AND sr.organization_id = je.organization_id)
                END`
          : sql`CASE je.source_type
                  WHEN 'purchase' THEN 'purchase:' || je.source_id
                  WHEN 'expense' THEN 'expense:' || je.source_id
                  WHEN 'bill_payment' THEN (SELECT bp.document_type || ':' || bp.document_id FROM bill_payments bp WHERE bp.id = je.source_id AND bp.organization_id = je.organization_id)
                  WHEN 'purchase_return' THEN (SELECT 'purchase:' || pr.purchase_id FROM purchase_returns pr WHERE pr.id = je.source_id AND pr.organization_id = je.organization_id)
                END`;
    return rowsOf<Row>(
      await this.scope.db.execute(sql`
        WITH lines AS (
          SELECT jl.id::text AS id, jl.party_id, ${name} AS party_name, jl.entry_date, ${due} AS due, ${sign} AS amount, ${doc} AS doc
          FROM journal_lines jl
          JOIN journal_entries je ON je.id = jl.entry_id AND je.status = 'posted'
          JOIN accounts a ON a.id = jl.account_id AND a.subtype = ${side}
          ${joins}
          WHERE jl.organization_id = ${this.orgId} AND jl.entry_date <= ${asOf}
        ), items AS ( -- documents netted with what was recorded against them; unallocated lines as they are
          SELECT min(id) AS id, party_id, max(party_name) AS party_name,
                 coalesce(min(entry_date) FILTER (WHERE amount > 0), min(entry_date)) AS entry_date,
                 coalesce(min(due) FILTER (WHERE amount > 0), min(due)) AS due, sum(amount) AS amount
          FROM lines WHERE doc IS NOT NULL GROUP BY party_id, doc
          UNION ALL
          SELECT id, party_id, party_name, entry_date, due, amount FROM lines WHERE doc IS NULL
        ), balances AS (
          SELECT party_id, max(party_name) AS party_name, sum(amount) AS balance FROM items GROUP BY party_id
        ), charges AS (
          SELECT l.party_id, l.due, l.amount,
                 sum(l.amount) OVER (PARTITION BY l.party_id ORDER BY l.entry_date DESC, l.id DESC ROWS UNBOUNDED PRECEDING) - l.amount AS newer
          FROM items l WHERE l.amount > 0
        ), open_items AS (
          SELECT ch.party_id, ch.due, least(ch.amount, b.balance - ch.newer) AS amount
          FROM charges ch JOIN balances b ON b.party_id IS NOT DISTINCT FROM ch.party_id
          WHERE b.balance > 0 AND ch.newer < b.balance
          UNION ALL -- credit balances (prepayments, over-payments) are shown as current so totals reconcile
          SELECT party_id, ${asOf}::date, balance FROM balances WHERE balance < 0
        )
        SELECT o.party_id AS party_id, coalesce(max(b.party_name), 'Unassigned') AS party,
               coalesce(sum(o.amount) FILTER (WHERE ${asOf}::date - o.due <= 0), 0)::text AS current,
               coalesce(sum(o.amount) FILTER (WHERE ${asOf}::date - o.due BETWEEN 1 AND 30), 0)::text AS d1_30,
               coalesce(sum(o.amount) FILTER (WHERE ${asOf}::date - o.due BETWEEN 31 AND 60), 0)::text AS d31_60,
               coalesce(sum(o.amount) FILTER (WHERE ${asOf}::date - o.due BETWEEN 61 AND 90), 0)::text AS d61_90,
               coalesce(sum(o.amount) FILTER (WHERE ${asOf}::date - o.due > 90), 0)::text AS over_90,
               sum(o.amount)::text AS total
        FROM open_items o JOIN balances b ON b.party_id IS NOT DISTINCT FROM o.party_id
        GROUP BY o.party_id HAVING sum(o.amount) <> 0 ORDER BY sum(o.amount) DESC`),
    );
  }

  async receivablesAging(asOf: string, allocation: AgingAllocation = 'fifo') {
    const rows = await this.ledgerAging(asOf, 'receivable', allocation);
    return rows.map(({ party_id, party, ...r }) => ({ customer_id: party_id, customer: party, ...r }));
  }

  async payablesAging(asOf: string, allocation: AgingAllocation = 'fifo') {
    const rows = await this.ledgerAging(asOf, 'payable', allocation);
    return rows.map(({ party_id, party, ...r }) => ({ supplier_id: party_id, supplier: party === 'Unassigned' ? 'No supplier' : party, ...r }));
  }

  async inventoryValuation(locationId?: string) {
    return rowsOf<Row>(
      await this.scope.db.execute(sql`
        SELECT p.sku, p.name, c.name AS category, sum(b.quantity)::text AS quantity,
               CASE WHEN sum(b.quantity) <> 0 THEN (sum(b.total_value) / sum(b.quantity))::numeric(24,4)::text ELSE '0' END AS average_cost,
               sum(b.total_value)::text AS value, p.selling_price::text AS selling_price, p.currency AS price_currency
        FROM inventory_balances b JOIN products p ON p.id = b.product_id LEFT JOIN categories c ON c.id = p.category_id
        WHERE b.organization_id = ${this.orgId} ${locationId ? sql`AND b.location_id = ${locationId}` : sql``}
        GROUP BY p.id, c.name, p.currency HAVING sum(b.quantity) <> 0 OR sum(b.total_value) <> 0 ORDER BY p.name`),
    );
  }

  async expenseBreakdown(from: string, to: string) {
    return rowsOf<Row>(
      await this.scope.db.execute(sql`
        SELECT a.code, a.name AS account, sum(l.debit - l.credit)::text AS amount, count(DISTINCT l.entry_id)::int AS entries
        FROM journal_lines l JOIN accounts a ON a.id = l.account_id JOIN journal_entries e ON e.id = l.entry_id
        WHERE a.organization_id = ${this.orgId} AND a.account_type IN ('expense', 'other_expense') AND l.entry_date BETWEEN ${from} AND ${to} AND e.entry_type <> 'closing'
        GROUP BY a.id ORDER BY sum(l.debit - l.credit) DESC`),
    );
  }

  /** Gross profit by product from sale lines (net revenue vs moving-average cost), net of refunds. */
  async productProfitability(from: string, to: string) {
    return rowsOf<Row>(
      await this.scope.db.execute(sql`
        WITH sold AS (
          SELECT l.product_id, sum(l.quantity) AS qty, sum(l.net_amount) AS revenue, sum(l.cost_total) AS cost
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id
          WHERE s.organization_id = ${this.orgId} AND s.status = 'completed' AND s.business_date BETWEEN ${from} AND ${to} GROUP BY l.product_id
        ), returned AS (
          SELECT rl.product_id, sum(rl.quantity) AS qty, sum(rl.net_amount) AS revenue, sum(rl.cost_total) AS cost
          FROM sale_refund_lines rl JOIN sale_refunds r ON r.id = rl.refund_id
          WHERE r.organization_id = ${this.orgId} AND r.business_date BETWEEN ${from} AND ${to} GROUP BY rl.product_id
        )
        SELECT p.sku, p.name, (coalesce(s.qty,0) - coalesce(r.qty,0))::text AS quantity,
               (coalesce(s.revenue,0) - coalesce(r.revenue,0))::text AS revenue, (coalesce(s.cost,0) - coalesce(r.cost,0))::text AS cogs,
               ((coalesce(s.revenue,0) - coalesce(r.revenue,0)) - (coalesce(s.cost,0) - coalesce(r.cost,0)))::text AS gross_profit
        FROM products p LEFT JOIN sold s ON s.product_id = p.id LEFT JOIN returned r ON r.product_id = p.id
        WHERE p.organization_id = ${this.orgId} AND (s.product_id IS NOT NULL OR r.product_id IS NOT NULL)
        ORDER BY 6 DESC`),
    );
  }

  async purchaseReport(from: string, to: string) {
    return rowsOf<Row>(
      await this.scope.db.execute(sql`
        SELECT s.name AS supplier, count(*)::int AS bills, sum(p.total_base)::text AS total, sum(p.tax_total * p.exchange_rate)::text AS tax,
               sum(p.amount_paid * p.exchange_rate)::text AS paid, sum(p.balance_due * p.exchange_rate)::text AS outstanding
        FROM purchases p JOIN suppliers s ON s.id = p.supplier_id
        WHERE p.organization_id = ${this.orgId} AND p.status = 'posted' AND p.purchase_date BETWEEN ${from} AND ${to}
        GROUP BY s.id, s.name ORDER BY sum(p.total_base) DESC`),
    );
  }

  /** VAT and withholding summary from tax-coded journal lines and tax liability accounts. */
  /** Net base and tax per tax code from the documents (sales net of refunds; purchases net of returns; approved expenses). */
  private async vatBases(from: string, to: string) {
    const org = this.orgId;
    return rowsOf<Row>(
      await this.scope.db.execute(sql`
        WITH lines AS (
          SELECT 'sales' AS side, l.tax_code_id, l.net_amount AS base, l.tax_amount AS tax
          FROM sale_lines l JOIN sales s ON s.id = l.sale_id
          WHERE s.organization_id = ${org} AND s.status = 'completed' AND s.business_date BETWEEN ${from} AND ${to}
          UNION ALL
          SELECT 'sales', sl.tax_code_id, -rl.net_amount, -rl.tax_amount
          FROM sale_refund_lines rl JOIN sale_refunds r ON r.id = rl.refund_id JOIN sale_lines sl ON sl.id = rl.sale_line_id
          WHERE r.organization_id = ${org} AND r.business_date BETWEEN ${from} AND ${to}
          UNION ALL
          SELECT 'purchases', pl.tax_code_id, pl.net_amount * p.exchange_rate, pl.tax_amount * p.exchange_rate
          FROM purchase_lines pl JOIN purchases p ON p.id = pl.purchase_id
          WHERE p.organization_id = ${org} AND p.status = 'posted' AND p.purchase_date BETWEEN ${from} AND ${to}
          UNION ALL
          SELECT 'purchases', pl.tax_code_id, -prl.net_amount * p.exchange_rate, -prl.tax_amount * p.exchange_rate
          FROM purchase_return_lines prl JOIN purchase_returns pr ON pr.id = prl.return_id
          JOIN purchase_lines pl ON pl.id = prl.purchase_line_id JOIN purchases p ON p.id = pr.purchase_id
          WHERE pr.organization_id = ${org} AND pr.return_date BETWEEN ${from} AND ${to}
          UNION ALL
          SELECT 'purchases', e.tax_code_id, e.subtotal * e.exchange_rate, e.tax_amount * e.exchange_rate
          FROM expenses e WHERE e.organization_id = ${org} AND e.status = 'approved' AND e.expense_date BETWEEN ${from} AND ${to}
        )
        SELECT l.side, coalesce(t.code, 'NONE') AS code, coalesce(t.name, 'No tax code') AS name, coalesce(t.treatment, 'out_of_scope') AS treatment,
               round(sum(l.base), 4)::text AS base, round(sum(l.tax), 4)::text AS tax
        FROM lines l LEFT JOIN tax_codes t ON t.id = l.tax_code_id
        GROUP BY l.side, t.code, t.name, t.treatment ORDER BY l.side DESC, coalesce(t.code, 'NONE')`),
    );
  }

  async taxSummary(from: string, to: string) {
    const vat = rowsOf<Row>(
      await this.scope.db.execute(sql`
        SELECT t.code, t.name, a.account_type AS side,
               sum(CASE WHEN a.account_type = 'liability' THEN l.credit - l.debit ELSE l.debit - l.credit END)::text AS tax
        FROM journal_lines l JOIN tax_codes t ON t.id = l.tax_code_id JOIN accounts a ON a.id = l.account_id
        WHERE l.organization_id = ${this.orgId} AND l.entry_date BETWEEN ${from} AND ${to}
        GROUP BY t.code, t.name, a.account_type ORDER BY t.code`),
    );
    const payables = rowsOf<Row>(
      await this.scope.db.execute(sql`
        SELECT m.mapping_key AS tax, sum(l.credit - l.debit)::text AS amount
        FROM journal_lines l JOIN account_mappings m ON m.account_id = l.account_id AND m.organization_id = ${this.orgId}
        WHERE l.organization_id = ${this.orgId} AND l.entry_date BETWEEN ${from} AND ${to}
          AND m.mapping_key IN ('withholding_tax_payable', 'salary_tax_payable', 'fringe_benefit_tax_payable', 'social_security_payable')
        GROUP BY m.mapping_key`),
    );
    const output = sum(vat.filter((v) => v.side === 'liability').map((v) => v.tax as string));
    const input = sum(vat.filter((v) => v.side === 'asset').map((v) => v.tax as string));
    const bases = await this.vatBases(from, to);
    const byTreatment = (side: string) => {
      const out: Record<string, string> = { standard: '0.0000', zero_rated: '0.0000', exempt: '0.0000', out_of_scope: '0.0000' };
      for (const b of bases.filter((x) => x.side === side)) out[b.treatment as string] = toMoney(dec(out[b.treatment as string] ?? 0).plus(b.base as string));
      return out;
    };
    const salesBases = byTreatment('sales');
    return {
      from, to, vat, outputVat: toMoney(output), inputVat: toMoney(input), netVatPayable: toMoney(output.minus(input)), otherTaxes: payables,
      /** Taxable bases per tax code and treatment, for the VAT return (audit F-13). Base currency, net of refunds/returns. */
      bases,
      salesBasesByTreatment: salesBases,
      purchaseBasesByTreatment: byTreatment('purchases'),
      /** Sales turnover excluding VAT (all treatments), the base for turnover-based prepayments. */
      turnover: toMoney(sum(Object.values(salesBases))),
    };
  }
}
