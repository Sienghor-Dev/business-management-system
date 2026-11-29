import { sql } from 'drizzle-orm';
import { BusinessRuleError, dec, sum, toMoney } from '@bms/shared';
import type { DbExecutor } from '@bms/database';
import type { TenantContext } from '../../../shared/context';
import { rowsOf } from '../../../shared/sequences';

export interface TrialBalanceRow {
  accountId: string; code: string; name: string; accountType: string; normalBalance: string;
  openingDebit: string; openingCredit: string; periodDebit: string; periodCredit: string; closingDebit: string; closingCredit: string;
}

/** Ledger reports computed from posted journal lines only. */
export class LedgerQueries {
  constructor(private readonly scope: { db: DbExecutor; tenant: TenantContext }) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  async trialBalance(from: string, to: string) {
    const rows = rowsOf<Record<string, string>>(
      await this.scope.db.execute(sql`
        SELECT a.id, a.code, a.name, a.account_type, a.normal_balance,
               coalesce(sum(l.debit) FILTER (WHERE l.entry_date < ${from}), 0)::text AS od,
               coalesce(sum(l.credit) FILTER (WHERE l.entry_date < ${from}), 0)::text AS oc,
               coalesce(sum(l.debit) FILTER (WHERE l.entry_date BETWEEN ${from} AND ${to}), 0)::text AS pd,
               coalesce(sum(l.credit) FILTER (WHERE l.entry_date BETWEEN ${from} AND ${to}), 0)::text AS pc
        FROM accounts a JOIN journal_lines l ON l.account_id = a.id AND l.entry_date <= ${to}
        WHERE a.organization_id = ${this.orgId}
        GROUP BY a.id ORDER BY a.code`),
    );
    const net = (d: string, c: string) => dec(d).minus(c);
    const out: TrialBalanceRow[] = rows.map((r) => {
      const opening = net(r.od!, r.oc!);
      const closing = opening.plus(net(r.pd!, r.pc!));
      return {
        accountId: r.id!, code: r.code!, name: r.name!, accountType: r.account_type!, normalBalance: r.normal_balance!,
        openingDebit: toMoney(opening.gt(0) ? opening : 0), openingCredit: toMoney(opening.lt(0) ? opening.neg() : 0),
        periodDebit: toMoney(r.pd!), periodCredit: toMoney(r.pc!),
        closingDebit: toMoney(closing.gt(0) ? closing : 0), closingCredit: toMoney(closing.lt(0) ? closing.neg() : 0),
      };
    }).filter((r) => !(dec(r.closingDebit).eq(0) && dec(r.closingCredit).eq(0) && dec(r.periodDebit).eq(0) && dec(r.periodCredit).eq(0)));
    const totals = {
      periodDebit: toMoney(sum(out.map((r) => r.periodDebit))),
      periodCredit: toMoney(sum(out.map((r) => r.periodCredit))),
      closingDebit: toMoney(sum(out.map((r) => r.closingDebit))),
      closingCredit: toMoney(sum(out.map((r) => r.closingCredit))),
    };
    return { from, to, rows: out, totals, balanced: totals.closingDebit === totals.closingCredit && totals.periodDebit === totals.periodCredit };
  }

  async generalLedger(accountId: string, from: string, to: string) {
    const [acc] = rowsOf<Record<string, string>>(
      await this.scope.db.execute(sql`SELECT id, code, name, normal_balance FROM accounts WHERE id = ${accountId} AND organization_id = ${this.orgId}`),
    );
    if (!acc) throw new BusinessRuleError('Account not found');
    const sign = acc.normal_balance === 'debit' ? 1 : -1;
    const [open] = rowsOf<{ d: string; c: string }>(
      await this.scope.db.execute(sql`SELECT coalesce(sum(debit),0)::text AS d, coalesce(sum(credit),0)::text AS c FROM journal_lines WHERE account_id = ${accountId} AND entry_date < ${from}`),
    );
    const lines = rowsOf<Record<string, string>>(
      await this.scope.db.execute(sql`
        SELECT l.id, l.entry_date AS date, e.entry_no AS "entryNo", e.id AS "entryId", e.description AS "entryDescription", l.description,
               l.debit::text AS debit, l.credit::text AS credit, l.party_type AS "partyType", e.source_type AS "sourceType", e.source_ref AS "sourceRef",
               EXISTS (SELECT 1 FROM reconciled_lines r WHERE r.journal_line_id = l.id) AS reconciled
        FROM journal_lines l JOIN journal_entries e ON e.id = l.entry_id
        WHERE l.account_id = ${accountId} AND l.entry_date BETWEEN ${from} AND ${to}
        ORDER BY l.entry_date, e.entry_no, l.line_no`),
    );
    let running = dec(open!.d).minus(open!.c).times(sign);
    const opening = toMoney(running);
    const withBalance = lines.map((l) => {
      running = running.plus(dec(l.debit!).minus(l.credit!).times(sign));
      return { ...l, balance: toMoney(running) };
    });
    return { account: { id: acc.id, code: acc.code, name: acc.name, normalBalance: acc.normal_balance }, from, to, openingBalance: opening, closingBalance: toMoney(running), lines: withBalance };
  }

  /** Signed balances (debit positive) per account type in a date range — building block for statements. */
  async balancesByAccount(range: { from?: string; to: string }) {
    return rowsOf<{ id: string; code: string; name: string; account_type: string; subtype: string | null; parent_id: string | null; net: string }>(
      await this.scope.db.execute(sql`
        SELECT a.id, a.code, a.name, a.account_type, a.subtype, a.parent_id, coalesce(sum(l.debit - l.credit), 0)::text AS net
        FROM accounts a JOIN journal_lines l ON l.account_id = a.id
        WHERE a.organization_id = ${this.orgId} AND l.entry_date <= ${range.to} ${range.from ? sql`AND l.entry_date >= ${range.from}` : sql``}
        GROUP BY a.id ORDER BY a.code`),
    );
  }
}
