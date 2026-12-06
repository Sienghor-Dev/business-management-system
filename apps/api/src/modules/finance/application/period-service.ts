import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, NotFoundError, dec, monthRange, neg, sum, toBusinessDate, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { LedgerQueries } from '../infrastructure/ledger-queries';
import { PostingService } from './posting-service';
import { FxRevaluationService } from './fx-revaluation-service';
import { PeriodRepository } from '../infrastructure/period-repository';

type Uncosted = Awaited<ReturnType<PeriodRepository['uncostedStock']>>;
const uncostedSummary = (u: Uncosted) => {
  const names = u.products.map((p) => p.name).join(', ');
  return `${u.count} product${u.count === 1 ? '' : 's'} in stock ${u.count === 1 ? 'has' : 'have'} no cost (${names}${u.count > u.products.length ? ', …' : ''}).`;
};
const uncostedRemedy = (openingPosted: boolean) =>
  openingPosted ? 'Opening balances are already posted: revalue these products with their unit cost.' : 'Give them a unit cost in Opening balances → Inventory valuation.';

export interface ChecklistItem {
  key: string;
  label: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
}

export class PeriodService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new PeriodRepository(db, this.orgId);
  }

  /** Make sure monthly periods exist from the books start up to the current month. */
  private async ensurePeriods(tx: DbExecutor) {
    const s = await this.repo(tx).settings();
    const today = toBusinessDate(new Date(), this.scope.tenant.organization.timezone);
    let cursor = (s?.booksStartDate ?? today).slice(0, 7);
    const end = today.slice(0, 7);
    const posting = new PostingService(tx, this.scope);
    while (cursor <= end) {
      await posting.ensurePeriod(`${cursor}-01`);
      const [y, m] = cursor.split('-').map(Number) as [number, number];
      cursor = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
    }
  }

  async list() {
    await this.scope.db.transaction((tx) => this.ensurePeriods(tx));
    const [periods, events] = await Promise.all([this.repo().periods(), this.repo().events()]);
    return periods.map((p) => ({ ...p, events: events.filter((e) => e.e.periodId === p.id).map((e) => ({ action: e.e.action, reason: e.e.reason, at: e.e.createdAt, actor: e.actor })) }));
  }

  private async period(tx: DbExecutor, id: string) {
    const p = await this.repo(tx).lock(id);
    if (!p) throw new NotFoundError('Accounting period');
    return p;
  }

  /** Products in stock with no cost, for the warning shown across Finance (and the close checklist). */
  async uncostedStock(limit = 20) {
    const u = await this.repo().uncostedStock(limit);
    return { ...u, message: u.count ? `${uncostedSummary(u)} ${uncostedRemedy(u.openingBalancesPosted)}` : null };
  }

  async checklist(id: string, tx: DbExecutor = this.scope.db): Promise<{ items: ChecklistItem[]; trialBalance: Awaited<ReturnType<LedgerQueries['trialBalance']>> }> {
    const p = await this.period(tx, id);
    const repo = this.repo(tx);
    const items: ChecklistItem[] = [];
    const earlierOpen = await repo.openPeriodsBefore(p.startDate);
    items.push({ key: 'sequence', label: 'Earlier periods closed', status: earlierOpen.length ? 'error' : 'ok', detail: earlierOpen.length ? `Close ${earlierOpen.map((x) => x.name).join(', ')} first` : 'All earlier periods are closed' });
    const drafts = await repo.draftEntries(p.startDate, p.endDate);
    items.push({ key: 'drafts', label: 'No unposted journal entries', status: drafts ? 'error' : 'ok', detail: drafts ? `${drafts} draft entr${drafts === 1 ? 'y' : 'ies'} in this period` : 'Nothing unposted' });
    const sessions = await repo.unapprovedCashSessions(p.endDate);
    items.push({ key: 'cash_sessions', label: 'Cash registers closed and approved', status: sessions ? 'error' : 'ok', detail: sessions ? `${sessions} register session(s) still open or awaiting approval` : 'All sessions approved' });
    const pending = await repo.unapprovedExpenses(p.startDate, p.endDate);
    items.push({ key: 'expenses', label: 'Expenses reviewed', status: pending ? 'warning' : 'ok', detail: pending ? `${pending} expense(s) in this period are not approved` : 'All expenses approved or rejected' });
    const banks = await repo.bankReconciliationStatus(p.endDate);
    const unreconciled = banks.filter((b) => !b.last || b.last < p.endDate);
    items.push({ key: 'bank', label: 'Bank accounts reconciled', status: unreconciled.length ? 'warning' : 'ok', detail: unreconciled.length ? `Not reconciled to ${p.endDate}: ${unreconciled.map((b) => b.name).join(', ')}` : 'All bank accounts reconciled' });
    const today = toBusinessDate(new Date(), this.scope.tenant.organization.timezone);
    if (p.endDate >= today) {
      const inv = await repo.inventoryLedgerVersusStock();
      const diff = dec(inv.ledger).minus(inv.stock);
      items.push({ key: 'inventory', label: 'Inventory ledger matches stock valuation', status: diff.eq(0) ? 'ok' : 'warning', detail: diff.eq(0) ? `Both ${toMoney(inv.ledger)}` : `Ledger ${toMoney(inv.ledger)} vs stock ${toMoney(inv.stock)} (difference ${toMoney(diff)}; stock received before Finance needs an opening valuation)` });
      // Ledger and stock can agree at zero while stock has no cost — the check above cannot see that.
      const u = await repo.uncostedStock(3);
      items.push({
        key: 'uncosted_stock',
        label: 'Stock on hand has a cost',
        status: u.count ? 'warning' : 'ok',
        detail: u.count ? `${uncostedSummary(u)} Sales of them record no cost of goods sold, so profit is overstated. ${uncostedRemedy(u.openingBalancesPosted)}` : 'Every product in stock has a cost',
      });
    }
    // B5: foreign-currency balances valued at the closing rate (only when there are any).
    const fx = await new FxRevaluationService(this.scope).checkItem(tx, id);
    if (fx) items.push({ key: 'fx_revaluation', label: 'Foreign balances revalued at the closing rate', ...fx });
    const tb = await new LedgerQueries({ db: tx, tenant: this.scope.tenant }).trialBalance(p.startDate, p.endDate);
    items.push({ key: 'trial_balance', label: 'Trial balance balances', status: tb.balanced ? 'ok' : 'error', detail: `Debits ${tb.totals.closingDebit} / credits ${tb.totals.closingCredit}` });
    return { items, trialBalance: tb };
  }

  private isFiscalYearEnd(endDate: string, startMonth: number) {
    const month = Number(endDate.slice(5, 7));
    return month === (startMonth === 1 ? 12 : startMonth - 1);
  }

  async close(id: string, acknowledgeWarnings: boolean) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.period(tx, id);
      if (p.status === 'closed') throw new ConflictError(`${p.name} is already closed`);
      const { items, trialBalance } = await this.checklist(id, tx);
      const errors = items.filter((i) => i.status === 'error');
      if (errors.length) throw new BusinessRuleError(`Cannot close ${p.name}: ${errors.map((e) => e.detail).join('; ')}`, { checklist: items });
      const warnings = items.filter((i) => i.status === 'warning');
      if (warnings.length && !acknowledgeWarnings) throw new BusinessRuleError(`Review before closing ${p.name}: ${warnings.map((w) => w.detail).join('; ')}`, { checklist: items, requiresAcknowledgement: true });

      let closingEntryId: string | null = null;
      const repo = this.repo(tx);
      const settings = await repo.settings();
      if (this.isFiscalYearEnd(p.endDate, settings?.fiscalYearStartMonth ?? 1)) {
        // Year-end: move revenue and expense balances into retained earnings.
        const startMonth = settings?.fiscalYearStartMonth ?? 1;
        const endYear = Number(p.endDate.slice(0, 4));
        const fyStart = startMonth === 1 ? `${endYear}-01-01` : monthRange(endYear - 1, startMonth).from;
        const balances = await repo.incomeStatementBalances(fyStart, p.endDate);
        if (balances.length) {
          const net = sum(balances.map((b) => b.net));
          const entry = await new PostingService(tx, this.scope).post({
            date: p.endDate, entryType: 'closing', description: `Year-end closing ${fyStart} – ${p.endDate}`,
            source: { type: 'accounting_period', id: p.id, event: 'closing', ref: p.name },
            lines: [...balances.map((b) => ({ account: { id: b.id }, amount: neg(b.net), description: 'Close to retained earnings' })), { account: { key: 'retained_earnings' as const }, amount: net, description: 'Net result for the year' }],
          });
          closingEntryId = entry?.id ?? null;
        }
      }
      await repo.update(id, { status: 'closed', closedAt: new Date(), closedBy: this.scope.tenant.userId, closingEntryId });
      await repo.insertEvent({ periodId: id, action: 'close', reason: warnings.length ? `Closed with acknowledged warnings: ${warnings.map((w) => w.label).join(', ')}` : null, report: { checklist: items, totals: trialBalance.totals }, actorUserId: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'period.closed', entityType: 'accounting_period', entityId: id, summary: `Accounting period ${p.name} closed${closingEntryId ? ' with year-end closing entry' : ''}` });
    });
    return this.list();
  }

  async reopen(id: string, reason: string) {
    await this.scope.db.transaction(async (tx) => {
      const p = await this.period(tx, id);
      if (p.status !== 'closed') throw new BusinessRuleError(`${p.name} is not closed`);
      const repo = this.repo(tx);
      const later = await repo.closedPeriodsAfter(p.startDate);
      if (later.length) throw new BusinessRuleError(`Reopen later periods first: ${later.map((l) => l.name).join(', ')}`);
      await repo.update(id, { status: 'open', closedAt: null, closedBy: null, closingEntryId: null });
      if (p.closingEntryId) await new PostingService(tx, this.scope).reverseEntry(p.closingEntryId, p.endDate, `Reversal of year-end closing (period reopened: ${reason})`);
      await repo.insertEvent({ periodId: id, action: 'reopen', reason, actorUserId: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'period.reopened', entityType: 'accounting_period', entityId: id, summary: `Accounting period ${p.name} reopened: ${reason}` });
    });
    return this.list();
  }
}

