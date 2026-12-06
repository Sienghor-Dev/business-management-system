import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, ForbiddenError, NotFoundError, abs, currencyDecimals, dec, gt, mul, neg, round, secondCurrencyFor, sum, toBusinessDate, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import { can, type ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { PostingService } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import { lookupExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { CashSessionRepository, type DrawerTotals } from '../infrastructure/cash-session-repository';
import { CashService } from './cash-service';

const expectedOf = (openingFloat: string, t: DrawerTotals | undefined) =>
  t ? dec(openingFloat).plus(t.cashIn).minus(t.changeOut).minus(t.refunds).plus(t.payIns).minus(t.payOuts) : dec(openingFloat);
const netSales = (t: DrawerTotals | undefined) => (t ? dec(t.cashIn).minus(t.changeOut) : dec(0));

/**
 * The drawers a session must have: the base currency (the register's account) and the business's other cash
 * currency (dollars for a riel shop, riel for a dollar shop), each in a cash account of that currency. A cash
 * account for the other currency is created the first time a register needs one.
 */
export async function ensureSessionDrawers(tx: DbExecutor, scope: ServiceScope, sessionId: string, floats: Record<string, string> = {}) {
  const repo = new CashSessionRepository(tx, scope.tenant.organizationId);
  const base = scope.tenant.organization.baseCurrency;
  const s = await repo.find(sessionId);
  if (!s) throw new NotFoundError('Cash session');
  const have = new Set((await repo.drawers(sessionId)).map((d) => d.d.currency));
  if (!have.has(base)) await repo.insertDrawer({ sessionId, currency: base, cashAccountId: s.cashAccountId, openingFloat: s.openingFloat });
  const second = secondCurrencyFor(base);
  if (second && !have.has(second)) {
    let account = await repo.cashAccountIn(second);
    if (!account) {
      account = await new CashService(scope).createIn(tx, { name: `Cash on hand (${second})`, accountKind: 'cash', currency: second, active: true });
    }
    await repo.insertDrawer({ sessionId, currency: second, cashAccountId: account.id, openingFloat: toMoney(floats[second] ?? '0') });
  }
}

/** Daily cashier closing: open float → sales/refunds/pay-ins/outs → count → variance → approval, per currency. */
export class CashSessionService {
  constructor(private readonly scope: ServiceScope) {}
  private get t() {
    return this.scope.tenant;
  }
  private get base() {
    return this.t.organization.baseCurrency;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new CashSessionRepository(db, this.t.organizationId);
  }
  private today() {
    return toBusinessDate(new Date(), this.t.organization.timezone);
  }

  async current() {
    const s = await this.repo().openSessionOf(this.t.userId);
    return s ? this.get(s.id) : null;
  }

  async open(input: { cashAccountId?: string; locationId?: string; openingFloat: string; floats?: { currency: string; amount: string }[] }) {
    const second = secondCurrencyFor(this.base);
    const floats: Record<string, string> = {};
    for (const f of input.floats ?? []) {
      if (f.currency === this.base) throw new BusinessRuleError(`Give the ${this.base} float as the opening float`);
      if (f.currency !== second) throw new BusinessRuleError(`This register does not hold ${f.currency}`);
      floats[f.currency] = f.amount;
    }
    const id = await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const location = await resolveLocation(tx, this.t.organizationId, input.locationId);
      let accountId = input.cashAccountId;
      if (!accountId) {
        const def = (await repo.cashAccountIn(this.base)) ?? (await repo.defaultCashAccount());
        if (!def) throw new BusinessRuleError('Create a cash account first');
        accountId = def.id;
      }
      const acc = await loadCashAccount(tx, this.t.organizationId, accountId);
      if (acc.accountKind !== 'cash') throw new BusinessRuleError('Cash registers use a cash account');
      if (acc.currency !== this.base) throw new BusinessRuleError(`Choose a cash account in ${this.base}; ${acc.currency} cash has its own drawer`);
      const sessionNo = await nextDocumentNumber(tx, this.t.organizationId, 'cash_session');
      const s = await repo.insert({ sessionNo, locationId: location.id, cashAccountId: acc.id, cashierId: this.t.userId, openingFloat: toMoney(input.openingFloat) });
      await ensureSessionDrawers(tx, this.scope, s.id, floats);
      const extra = Object.entries(floats).map(([c, a]) => ` + ${a} ${c}`).join('');
      await audit(tx, this.scope, { action: 'cash_session.opened', entityType: 'cash_session', entityId: s.id, summary: `${sessionNo} opened with float ${input.openingFloat} ${this.base}${extra}` });
      return s.id;
    });
    return this.get(id);
  }

  private async lockOwn(tx: DbExecutor, id: string) {
    const s = await this.repo(tx).find(id, { lock: true });
    if (!s) throw new NotFoundError('Cash session');
    return s;
  }

  async movement(id: string, input: { movementType: 'pay_in' | 'pay_out'; amount: string; currency?: string; counterAccountId?: string; reason: string }) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const s = await this.lockOwn(tx, id);
      if (s.status !== 'open') throw new BusinessRuleError('This session is closed');
      if (s.cashierId !== this.t.userId && !can(this.t, 'cash_sessions.approve')) throw new ForbiddenError('You can only record cash movements in your own session');
      await ensureSessionDrawers(tx, this.scope, id);
      const currency = input.currency ?? this.base;
      const drawer = (await repo.drawers(id)).find((d) => d.d.currency === currency);
      if (!drawer) throw new BusinessRuleError(`This register has no ${currency} drawer`);
      let rate = '1';
      if (currency !== this.base) {
        const found = await lookupExchangeRate(tx, this.t.organizationId, currency, this.base, this.today());
        if (!found) throw new BusinessRuleError(`Set today's ${currency} rate before moving ${currency} cash`);
        rate = found.rate;
      }
      const counter = input.counterAccountId ?? (await repo.ledgerAccountByCode('6800'))?.id;
      if (!counter) throw new BusinessRuleError('Choose the account for this cash movement');
      const m = await repo.insertMovement({ sessionId: id, movementType: input.movementType, amount: toMoney(input.amount), currency, counterAccountId: counter, reason: input.reason, createdBy: this.t.userId });
      const sign = input.movementType === 'pay_in' ? 1 : -1;
      const amountBase = currency === this.base ? dec(input.amount) : round(mul(input.amount, rate), currencyDecimals(this.base));
      const foreign = currency !== this.base;
      const entry = await new PostingService(tx, this.scope).post({
        date: this.today(), entryType: 'system', description: `${s.sessionNo} ${input.movementType.replace('_', '-')}: ${input.reason}`,
        source: { type: 'cash_session_movement', id: m.id, event: 'posted', ref: s.sessionNo },
        lines: [
          { account: { id: drawer.ledgerAccountId }, amount: amountBase.times(sign), currency, exchangeRate: rate, foreignAmount: foreign ? dec(input.amount).times(sign) : undefined },
          { account: { id: counter }, amount: amountBase.times(-sign) },
        ],
      });
      await repo.setMovementEntry(m.id, entry?.id ?? null);
    });
    return this.get(id);
  }

  /** Rate to value a drawer in base currency today (1 for base); null when none is saved. */
  private async rateOf(tx: DbExecutor, currency: string) {
    if (currency === this.base) return '1';
    return (await lookupExchangeRate(tx, this.t.organizationId, currency, this.base, this.today()))?.rate ?? null;
  }

  /** Count each drawer. A variance above the configured threshold (in base currency) needs manager approval. */
  async close(id: string, input: { countedCash: string; counts?: { currency: string; amount: string }[]; denominations?: Record<string, number>; note?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const s = await this.lockOwn(tx, id);
      if (s.status !== 'open') throw new ConflictError('This session is already closed');
      if (s.cashierId !== this.t.userId && !can(this.t, 'cash_sessions.approve')) throw new ForbiddenError('Only the cashier or a manager can close this session');
      await ensureSessionDrawers(tx, this.scope, id);
      const drawers = await repo.drawers(id);
      const totals = new Map((await repo.drawerTotals(id, this.base)).map((t) => [t.currency, t]));
      for (const c of input.counts ?? []) if (c.currency === this.base || !drawers.some((d) => d.d.currency === c.currency)) throw new BusinessRuleError(`This register has no separate ${c.currency} drawer`);
      const decimals = currencyDecimals(this.base);
      type Big = ReturnType<typeof dec>;
      const results: { currency: string; t: DrawerTotals | undefined; expected: Big; counted: Big; variance: Big; rate: string; varianceBase: Big }[] = [];
      for (const { d } of drawers) {
        const t = totals.get(d.currency);
        const expected = expectedOf(d.openingFloat, t);
        const given = d.currency === this.base ? input.countedCash : input.counts?.find((c) => c.currency === d.currency)?.amount;
        if (given === undefined && !expected.eq(0)) throw new BusinessRuleError(`Count the ${d.currency} in the drawer too (expected ${toMoney(expected)} ${d.currency})`);
        const counted = dec(given ?? '0');
        const variance = counted.minus(expected);
        const rate = await this.rateOf(tx, d.currency);
        if (!rate && (!variance.eq(0) || !expected.eq(0))) throw new BusinessRuleError(`Set today's ${d.currency} rate before closing the register`);
        const r = rate ?? '1';
        const varianceBase = round(mul(variance, r), decimals);
        await repo.updateDrawer(d.id, { expectedCash: toMoney(expected), countedCash: toMoney(counted), variance: toMoney(variance), closingRate: r, varianceBase: toMoney(varianceBase) });
        results.push({ currency: d.currency, t, expected, counted, variance, rate: r, varianceBase });
      }
      // Session totals are the drawers valued in base currency at today's rate.
      const inBase = (v: (x: (typeof results)[number]) => Big) => toMoney(sum(results.map((x) => round(mul(v(x), x.rate), decimals))));
      const varianceBase = sum(results.map((x) => x.varianceBase));
      const requiresApproval = gt(sum(results.map((x) => abs(x.varianceBase))), await repo.varianceThreshold());
      await repo.update(id, {
        status: 'closed', closedAt: new Date(), cashSales: inBase((x) => netSales(x.t)), cashRefunds: inBase((x) => dec(x.t?.refunds ?? 0)), payIns: inBase((x) => dec(x.t?.payIns ?? 0)), payOuts: inBase((x) => dec(x.t?.payOuts ?? 0)),
        expectedCash: inBase((x) => x.expected), countedCash: inBase((x) => x.counted), variance: toMoney(varianceBase), denominations: input.denominations ?? null, closingNote: input.note ?? null, requiresApproval,
      });
      const detail = results.map((x) => `${x.currency}: expected ${toMoney(x.expected)}, counted ${toMoney(x.counted)}, variance ${toMoney(x.variance)}`).join('; ');
      await audit(tx, this.scope, { action: 'cash_session.closed', entityType: 'cash_session', entityId: id, summary: `${s.sessionNo} closed — ${detail}` });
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

  /** Post each drawer's variance to its own cash account (Dr/Cr Cash over/short) and mark approved. */
  private async finalize(tx: DbExecutor, id: string, note: string) {
    const repo = this.repo(tx);
    const s = (await repo.find(id))!;
    const drawers = (await repo.drawers(id)).filter((x) => !dec(x.d.variance ?? 0).eq(0));
    let entryId: string | null = null;
    if (drawers.length) {
      const lines = drawers.map(({ d, ledgerAccountId }) => ({
        account: { id: ledgerAccountId }, amount: d.varianceBase ?? '0', currency: d.currency, exchangeRate: d.closingRate ?? '1',
        foreignAmount: d.currency !== this.base ? (d.variance ?? '0') : undefined, description: `${d.currency} drawer ${dec(d.variance ?? 0).gt(0) ? 'over' : 'short'}`,
      }));
      const total = sum(drawers.map((x) => x.d.varianceBase ?? '0'));
      const entry = await new PostingService(tx, this.scope).post({
        date: toBusinessDate(s.closedAt ?? new Date(), this.t.organization.timezone), entryType: 'system',
        description: `${s.sessionNo} cash ${total.gte(0) ? 'overage' : 'shortage'}`,
        source: { type: 'cash_session', id, event: 'variance', ref: s.sessionNo },
        lines: [...lines, { account: { key: 'cash_over_short' }, amount: neg(total), description: 'Cash over/short' }],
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
    const open = s.s.status === 'open';
    const [drawers, totals, movements] = await Promise.all([repo.drawers(id), repo.drawerTotals(id, this.base), repo.movements(id)]);
    const byCurrency = new Map(totals.map((t) => [t.currency, t]));
    const currencies = [];
    for (const { d, accountName } of drawers) {
      const t = byCurrency.get(d.currency);
      currencies.push({
        currency: d.currency, accountName, openingFloat: d.openingFloat,
        cashIn: t?.cashIn ?? '0', changeOut: t?.changeOut ?? '0', refunds: t?.refunds ?? '0', payIns: t?.payIns ?? '0', payOuts: t?.payOuts ?? '0',
        expectedCash: open ? toMoney(expectedOf(d.openingFloat, t)) : d.expectedCash, countedCash: d.countedCash, variance: d.variance,
        rate: open ? await this.rateOf(this.scope.db, d.currency) : d.closingRate, varianceBase: d.varianceBase,
      });
    }
    const baseDrawer = currencies.find((c) => c.currency === this.base);
    const live = open
      ? {
          cashSales: toMoney(netSales(byCurrency.get(this.base))), refunds: baseDrawer?.refunds ?? '0', payIns: baseDrawer?.payIns ?? '0', payOuts: baseDrawer?.payOuts ?? '0',
          expectedCash: baseDrawer?.expectedCash ?? toMoney(s.s.openingFloat),
        }
      : null;
    return { ...s.s, cashierName: s.cashierName, accountName: s.accountName, baseCurrency: this.base, currencies, movements, live };
  }
}
