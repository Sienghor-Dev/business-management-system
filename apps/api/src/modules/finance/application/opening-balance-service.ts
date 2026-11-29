import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, ConflictError, NotFoundError, dec, neg, sub, sum, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { resolveLocation } from '../../tenancy/application/organization-service';
import { locationsWithStock, revalueStock } from '../../inventory/application/revaluation';
import { PostingService, type PostingLine } from './posting-service';
import { OpeningBalanceRepository } from '../infrastructure/opening-balance-repository';

interface OpeningInput {
  asOfDate: string;
  notes?: string | null;
  lines: { accountId: string; debit: string; credit: string; partyType?: 'customer' | 'supplier' | null; partyId?: string | null; description?: string | null }[];
  inventory: { productId: string; locationId?: string; unitCost: string }[];
}

/** Opening balances when a business starts keeping books in the system. */
export class OpeningBalanceService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  private repo(db: DbExecutor = this.scope.db) {
    return new OpeningBalanceRepository(db, this.orgId);
  }

  private batch(tx: DbExecutor) {
    return this.repo(tx).batch();
  }

  async get() {
    const db = this.scope.db;
    const b = await this.batch(db);
    if (!b) return { batch: null, lines: [], inventory: [], validation: null };
    const [lines, inventory] = await Promise.all([this.repo(db).lines(b.id), this.repo(db).inventory(b.id)]);
    return {
      batch: b,
      lines: lines.map((x) => ({ ...x.l, accountCode: x.a.code, accountName: x.a.name, accountType: x.a.accountType })),
      inventory: inventory.map((x) => ({ ...x.i, productName: x.name, sku: x.sku, quantity: x.qty ?? '0', value: toMoney(dec(x.qty ?? '0').times(x.i.unitCost)) })),
      validation: await this.validate(db, b.id),
    };
  }

  async save(input: OpeningInput) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      let b = await repo.batch();
      if (b?.status === 'posted') throw new ConflictError('Opening balances have already been posted. Use journal entries for corrections.');
      if (!b) b = await repo.insertBatch({ asOfDate: input.asOfDate, notes: input.notes ?? null, createdBy: this.scope.tenant.userId });
      else await repo.updateBatch(b.id, { asOfDate: input.asOfDate, notes: input.notes ?? null });
      const accountIds = [...new Set(input.lines.map((l) => l.accountId))];
      const accounts = await repo.accountsById(accountIds);
      if (accounts.length !== accountIds.length) throw new NotFoundError('Account');
      const lines = input.lines.filter((l) => !dec(l.debit).eq(0) || !dec(l.credit).eq(0));
      await new PostingService(tx, this.scope).assertPartiesExist(lines);
      const inventory = [];
      for (const i of input.inventory) {
        const loc = await resolveLocation(tx, this.orgId, i.locationId);
        inventory.push({ productId: i.productId, locationId: loc.id, unitCost: dec(i.unitCost).toFixed(8) });
      }
      await repo.replaceContents(b.id, lines.map((l) => ({ ...l, debit: toMoney(l.debit), credit: toMoney(l.credit), partyType: l.partyType ?? null, partyId: l.partyId ?? null, description: l.description ?? null })), inventory);
      await audit(tx, this.scope, { action: 'opening_balance.saved', entityType: 'opening_balance', entityId: b.id, summary: `Opening balances draft saved as of ${input.asOfDate}` });
    });
    return this.get();
  }

  /** Explain every discrepancy instead of silently accepting it. */
  async validate(db: DbExecutor, batchId: string) {
    const [lines, inv] = await Promise.all([this.repo(db).lines(batchId), this.repo(db).inventory(batchId)]);
    const issues: { severity: 'error' | 'warning'; code: string; message: string }[] = [];
    for (const { l, a } of lines) {
      if (!a.isPostable) issues.push({ severity: 'error', code: 'header_account', message: `${a.code} ${a.name} is a header account` });
      if (a.subtype === 'receivable' && !l.partyId) issues.push({ severity: 'warning', code: 'missing_party', message: `${a.code}: link receivable balances to customers for aging reports` });
      if (a.subtype === 'payable' && !l.partyId) issues.push({ severity: 'warning', code: 'missing_party', message: `${a.code}: link payable balances to suppliers for aging reports` });
      if (a.subtype === 'inventory') issues.push({ severity: 'error', code: 'inventory_account', message: `Enter inventory through the stock valuation section, not account ${a.code}` });
    }
    for (const { qty, name } of inv) if (!qty || dec(qty).lte(0)) issues.push({ severity: 'warning', code: 'no_stock', message: `${name} has no stock on hand at that location; its valuation adds nothing` });
    const debit = sum(lines.map((x) => x.l.debit));
    const credit = sum(lines.map((x) => x.l.credit));
    const inventoryValue = sum(inv.map((x) => dec(x.qty ?? '0').times(x.i.unitCost).toFixed(4)));
    const totalDebit = debit.plus(inventoryValue);
    const difference = sub(totalDebit, credit);
    const assets = sum(lines.filter((x) => x.a.accountType === 'asset').map((x) => dec(x.l.debit).minus(x.l.credit).toString())).plus(inventoryValue);
    const liabilities = sum(lines.filter((x) => x.a.accountType === 'liability').map((x) => dec(x.l.credit).minus(x.l.debit).toString()));
    const equity = sum(lines.filter((x) => x.a.accountType === 'equity').map((x) => dec(x.l.credit).minus(x.l.debit).toString()));
    if (!difference.eq(0)) {
      issues.push({
        severity: 'error',
        code: 'unbalanced',
        message: `Debits ${toMoney(totalDebit)} (including inventory ${toMoney(inventoryValue)}) ${difference.gt(0) ? 'exceed' : 'are less than'} credits ${toMoney(credit)} by ${toMoney(difference.abs())}`,
      });
    }
    return {
      totalDebit: toMoney(totalDebit), totalCredit: toMoney(credit), inventoryValue: toMoney(inventoryValue), difference: toMoney(difference),
      accountingEquation: { assets: toMoney(assets), liabilities: toMoney(liabilities), equity: toMoney(equity), balanced: assets.eq(liabilities.plus(equity)) },
      issues,
      canPost: !issues.some((i) => i.severity === 'error' && i.code !== 'unbalanced'),
    };
  }

  async post(opts: { balanceDifferenceToEquity: boolean }) {
    await this.scope.db.transaction(async (tx) => {
      const b = await this.batch(tx);
      if (!b) throw new NotFoundError('Opening balance draft');
      if (b.status === 'posted') throw new ConflictError('Opening balances are already posted');
      const v = await this.validate(tx, b.id);
      const blocking = v.issues.filter((i) => i.severity === 'error' && i.code !== 'unbalanced');
      if (blocking.length) throw new BusinessRuleError(blocking.map((i) => i.message).join('; '), { issues: blocking });
      if (!dec(v.difference).eq(0) && !opts.balanceDifferenceToEquity) {
        throw new BusinessRuleError(`Opening balances are out of balance by ${dec(v.difference).abs().toString()}. Correct the figures, or explicitly post the difference to Opening balance equity.`, { difference: v.difference }, 'UNBALANCED_JOURNAL');
      }
      const repo = this.repo(tx);
      const lines = (await repo.lines(b.id)).map((x) => x.l);
      const inv = (await repo.inventory(b.id)).map((x) => x.i);
      let inventoryValue = dec(0);
      for (const i of inv) {
        const locs = await locationsWithStock(tx, this.orgId, i.productId);
        if (!locs.includes(i.locationId)) continue;
        const r = await revalueStock(tx, this.scope, { productId: i.productId, locationId: i.locationId, unitCost: i.unitCost, reason: 'Opening inventory valuation', referenceType: 'opening_balance', referenceId: b.id, referenceNo: 'OPENING' });
        inventoryValue = inventoryValue.plus(r.valueChange);
      }
      const posting: PostingLine[] = [
        ...lines.map((l) => ({ account: { id: l.accountId }, amount: dec(l.debit).minus(l.credit), partyType: l.partyType, partyId: l.partyId, description: l.description ?? 'Opening balance' })),
        { account: { key: 'inventory' }, amount: inventoryValue, description: 'Opening inventory valuation' },
      ];
      const diff = posting.reduce((s, l) => s.plus(l.amount as never), dec(0));
      if (!diff.eq(0)) posting.push({ account: { key: 'opening_balance_equity' }, amount: neg(diff), description: 'Opening balance difference' });
      const entry = await new PostingService(tx, this.scope).post({ date: b.asOfDate, entryType: 'opening', description: `Opening balances as of ${b.asOfDate}`, source: { type: 'opening_balance', id: b.id, event: 'posted', ref: 'OPENING' }, lines: posting });
      await repo.updateBatch(b.id, { status: 'posted', journalEntryId: entry?.id ?? null, postedBy: this.scope.tenant.userId, postedAt: new Date() });
      await repo.recordBooksStart(b.asOfDate, entry?.id ?? null);
      await audit(tx, this.scope, { action: 'opening_balance.posted', entityType: 'opening_balance', entityId: b.id, summary: `Opening balances posted as of ${b.asOfDate} (${entry?.entryNo ?? 'no amounts'})` });
    });
    return this.get();
  }
}
