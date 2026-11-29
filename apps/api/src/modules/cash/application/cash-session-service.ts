import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError, abs, dec, gt, neg, toBusinessDate, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { can, type ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { PostingService } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import { CashSessionRepository, type SessionTotals } from '../infrastructure/cash-session-repository';

const cashSales = (t: SessionTotals) => dec(t.cash_sales_base).plus(t.cash_sales_fx);
const expectedCash = (openingFloat: string, t: SessionTotals) => dec(openingFloat).plus(cashSales(t)).minus(t.refunds).plus(t.pay_ins).minus(t.pay_outs);

/** Daily cashier closing: open float → sales/refunds/pay-ins/outs → count → variance → approval. */
export class CashSessionService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new CashSessionRepository(db, this.t.organizationId);
  }

  async current() {
    const s = await this.repo().openSessionOf(this.t.userId);
    return s ? this.get(s.id) : null;
  }

  async open(input: { cashAccountId?: string; locationId?: string; openingFloat: string }) {
    const id = await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const location = await resolveLocation(tx, this.t.organizationId, input.locationId);
      let accountId = input.cashAccountId;
      if (!accountId) {
        const def = await repo.defaultCashAccount();
        if (!def) throw new BusinessRuleError('Create a cash account first');
        accountId = def.id;
      }
      const acc = await loadCashAccount(tx, this.t.organizationId, accountId);
      if (acc.accountKind !== 'cash') throw new BusinessRuleError('Cash registers use a cash account');
      const sessionNo = await nextDocumentNumber(tx, this.t.organizationId, 'cash_session');
      const s = await repo.insert({ sessionNo, locationId: location.id, cashAccountId: acc.id, cashierId: this.t.userId, openingFloat: toMoney(input.openingFloat) });
      await audit(tx, this.scope, { action: 'cash_session.opened', entityType: 'cash_session', entityId: s.id, summary: `${sessionNo} opened with float ${input.openingFloat}` });
      return s.id;
    });
    return this.get(id);
  }

  private async lockOwn(tx: DbExecutor, id: string) {
    const s = await this.repo(tx).find(id, { lock: true });
    if (!s) throw new NotFoundError('Cash session');
    return s;
  }

  async movement(id: string, input: { movementType: 'pay_in' | 'pay_out'; amount: string; counterAccountId?: string; reason: string }) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const s = await this.lockOwn(tx, id);
      if (s.status !== 'open') throw new BusinessRuleError('This session is closed');
      if (s.cashierId !== this.t.userId && !can(this.t, 'cash_sessions.approve')) throw new ForbiddenError('You can only record cash movements in your own session');
      const acc = await repo.cashAccount(s.cashAccountId);
      const counter = input.counterAccountId ?? (await repo.ledgerAccountByCode('6800'))?.id;
      if (!counter) throw new BusinessRuleError('Choose the account for this cash movement');
      const m = await repo.insertMovement({ sessionId: id, movementType: input.movementType, amount: toMoney(input.amount), counterAccountId: counter, reason: input.reason, createdBy: this.t.userId });
      const sign = input.movementType === 'pay_in' ? 1 : -1;
      const entry = await new PostingService(tx, this.scope).post({
        date: toBusinessDate(new Date(), this.t.organization.timezone), entryType: 'system', description: `${s.sessionNo} ${input.movementType.replace('_', '-')}: ${input.reason}`,
        source: { type: 'cash_session_movement', id: m.id, event: 'posted', ref: s.sessionNo },
        lines: [{ account: { id: acc.ledgerAccountId }, amount: dec(input.amount).times(sign) }, { account: { id: counter }, amount: dec(input.amount).times(-sign) }],
      });
      await repo.setMovementEntry(m.id, entry?.id ?? null);
    });
    return this.get(id);
  }

  /** Count the drawer. Variance above the configured threshold needs manager approval. */
  async close(id: string, input: { countedCash: string; denominations?: Record<string, number>; note?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const s = await this.lockOwn(tx, id);
      if (s.status !== 'open') throw new ConflictError('This session is already closed');
      if (s.cashierId !== this.t.userId && !can(this.t, 'cash_sessions.approve')) throw new ForbiddenError('Only the cashier or a manager can close this session');
      const t = await repo.totals(id);
      // Foreign-currency cash taken at the POS is converted to base for the expected figure.
      const expected = expectedCash(s.openingFloat, t);
      const variance = dec(input.countedCash).minus(expected);
      const requiresApproval = gt(abs(variance), await repo.varianceThreshold());
      await repo.update(id, {
        status: 'closed', closedAt: new Date(), cashSales: toMoney(cashSales(t)), cashRefunds: toMoney(t.refunds), payIns: toMoney(t.pay_ins), payOuts: toMoney(t.pay_outs),
        expectedCash: toMoney(expected), countedCash: toMoney(input.countedCash), variance: toMoney(variance), denominations: input.denominations ?? null, closingNote: input.note ?? null, requiresApproval,
      });
      await audit(tx, this.scope, { action: 'cash_session.closed', entityType: 'cash_session', entityId: id, summary: `${s.sessionNo} closed: expected ${toMoney(expected)}, counted ${toMoney(input.countedCash)}, variance ${toMoney(variance)}` });
      if (!requiresApproval) await this.finalize(tx, id, 'Auto-approved (within threshold)');
    });
    return this.get(id);
  }

  async approve(id: string, note?: string | null) {
    await this.scope.db.transaction(async (tx) => {
      const s = await this.lockOwn(tx, id);
      if (s.status !== 'closed') throw new BusinessRuleError('Only closed sessions can be approved');
      if (s.cashierId === this.t.userId && !this.t.isOwner) throw new ForbiddenError('A different user must approve your cash variance');
      await this.finalize(tx, id, note ?? 'Approved');
    });
    return this.get(id);
  }

  /** Post the variance (Dr/Cr Cash over/short) and mark approved. */
  private async finalize(tx: DbExecutor, id: string, note: string) {
    const repo = this.repo(tx);
    const s = (await repo.find(id))!;
    const acc = await repo.cashAccount(s.cashAccountId);
    const variance = dec(s.variance ?? '0');
    let entryId: string | null = null;
    if (!variance.eq(0)) {
      const entry = await new PostingService(tx, this.scope).post({
        date: toBusinessDate(s.closedAt ?? new Date(), this.t.organization.timezone), entryType: 'system',
        description: `${s.sessionNo} cash ${variance.gt(0) ? 'overage' : 'shortage'}`,
        source: { type: 'cash_session', id, event: 'variance', ref: s.sessionNo },
        lines: [{ account: { id: acc.ledgerAccountId }, amount: variance }, { account: { key: 'cash_over_short' }, amount: neg(variance) }],
      });
      entryId = entry?.id ?? null;
    }
    await repo.update(id, { status: 'approved', approvedBy: this.t.userId, approvedAt: new Date(), varianceEntryId: entryId });
    await audit(tx, this.scope, { action: 'cash_session.approved', entityType: 'cash_session', entityId: id, summary: `${s.sessionNo} approved: ${note}` });
  }

  list() {
    return this.repo().list(can(this.t, 'cash_sessions.approve') ? null : this.t.userId);
  }

  async get(id: string) {
    const repo = this.repo();
    const s = await repo.detail(id);
    if (!s) throw new NotFoundError('Cash session');
    if (s.s.cashierId !== this.t.userId && !can(this.t, 'cash_sessions.approve')) throw new NotFoundError('Cash session');
    const live = s.s.status === 'open' ? await repo.totals(id) : null;
    const movements = await repo.movements(id);
    const expectedNow = live ? toMoney(expectedCash(s.s.openingFloat, live)) : s.s.expectedCash;
    return { ...s.s, cashierName: s.cashierName, accountName: s.accountName, movements, live: live ? { cashSales: toMoney(cashSales(live)), refunds: live.refunds, payIns: live.pay_ins, payOuts: live.pay_outs, expectedCash: expectedNow } : null };
  }
}
