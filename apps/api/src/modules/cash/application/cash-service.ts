import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, dec, mul, neg, round, toMoney } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import { findExchangeRate } from '../../currency/infrastructure/exchange-rates';
import { PostingService, type PostingLine } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import { CashAccountRepository } from '../infrastructure/cash-account-repository';

export type CashTransactionType = 'receipt' | 'payment' | 'transfer' | 'deposit' | 'withdrawal';

/** Deposits and withdrawals are transfers whose direction between cash and bank is fixed. */
const MOVES: Partial<Record<CashTransactionType, { from: 'cash' | 'bank'; to: 'cash' | 'bank'; label: string }>> = {
  deposit: { from: 'cash', to: 'bank', label: 'Deposit' },
  withdrawal: { from: 'bank', to: 'cash', label: 'Withdrawal' },
};
// e-wallets behave like bank accounts for deposits/withdrawals.
const kindOf = (k: string) => (k === 'cash' ? 'cash' : 'bank');

type CashAccountInput = { name: string; accountKind: 'cash' | 'bank' | 'e_wallet'; currency: string; bankName?: string | null; accountNumber?: string | null; ledgerAccountId?: string; active: boolean };

export class CashService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private get base() {
    return this.scope.tenant.organization.baseCurrency;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new CashAccountRepository(db, this.orgId);
  }

  /** Cash & bank accounts with ledger balance (base) and native-currency balance. */
  list() {
    return this.repo().balances();
  }

  async create(input: CashAccountInput) {
    return this.scope.db.transaction((tx) => this.createIn(tx, input));
  }

  /** Create a cash/bank account (with its own ledger account) inside the caller's transaction. */
  async createIn(tx: DbExecutor, input: CashAccountInput) {
    {
      const repo = this.repo(tx);
      let ledgerId = input.ledgerAccountId;
      if (ledgerId) {
        const acc = await repo.findLedgerAccount(ledgerId);
        if (!acc || acc.accountType !== 'asset' || !acc.isPostable) throw new BusinessRuleError('Link a postable asset account');
      } else {
        // Each cash/bank account gets its own ledger account under 1100.
        const parent = await repo.findLedgerAccountByCode('1100');
        const used = await repo.ledgerCodesStartingWith('11');
        let n = 1140;
        while (used.has(String(n))) n++;
        if (n > 1199) throw new BusinessRuleError('No free account codes left under 1100; link an existing ledger account');
        const acc = await repo.insertLedgerAccount({ code: String(n), name: `${input.name}${input.currency !== this.base ? ` (${input.currency})` : ''}`, accountType: 'asset', subtype: input.accountKind === 'cash' ? 'cash' : 'bank', parentId: parent?.id ?? null, normalBalance: 'debit', currency: input.currency, isSystem: true });
        ledgerId = acc.id;
      }
      const row = await repo.insert({ ...input, ledgerAccountId: ledgerId });
      await audit(tx, this.scope, { action: 'cash_account.created', entityType: 'cash_account', entityId: row.id, summary: `${input.accountKind} account "${input.name}" (${input.currency}) created` });
      return row;
    }
  }

  async update(id: string, input: { name?: string; bankName?: string | null; accountNumber?: string | null; active?: boolean }) {
    return this.scope.db.transaction(async (tx) => {
      const before = await this.repo(tx).find(id);
      const row = await this.repo(tx).update(id, input);
      if (!before || !row) throw new NotFoundError('Cash account');
      await audit(tx, this.scope, { action: 'cash_account.updated', entityType: 'cash_account', entityId: id, summary: `Cash account "${row.name}" updated${!before.active && row.active ? ' (reactivated)' : ''}` });
      return row;
    });
  }

  private async rate(tx: DbExecutor, currency: string, date: string, given?: string) {
    if (currency === this.base) return '1';
    return given ?? findExchangeRate(tx, this.orgId, currency, this.base, date);
  }

  /** Receipts, payments, transfers, and bank deposits/withdrawals between cash and bank accounts. */
  async record(input: { transactionType: CashTransactionType; cashAccountId: string; counterCashAccountId?: string; counterAccountId?: string; transactionDate: string; amount: string; exchangeRate?: string; counterAmount?: string; reference?: string | null; description: string }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const cash = await loadCashAccount(tx, this.orgId, input.cashAccountId);
      const rate = await this.rate(tx, cash.currency, input.transactionDate, input.exchangeRate);
      const amountBase = toMoney(round(mul(input.amount, rate), 4));
      const foreign = cash.currency !== this.base;
      const no = await nextDocumentNumber(tx, this.orgId, 'cash_transaction');
      const lines: PostingLine[] = [];
      const move = MOVES[input.transactionType];
      if (input.transactionType === 'transfer' || move) {
        if (!input.counterCashAccountId || input.counterCashAccountId === cash.id) throw new BusinessRuleError('Choose a different destination account');
        const dest = await loadCashAccount(tx, this.orgId, input.counterCashAccountId);
        if (move && (kindOf(cash.accountKind) !== move.from || kindOf(dest.accountKind) !== move.to)) {
          throw new BusinessRuleError(`${move.label}s move money from a ${move.from} account to a ${move.to} account`);
        }
        const destAmount = dest.currency === cash.currency ? input.amount : input.counterAmount;
        if (!destAmount) throw new BusinessRuleError(`Enter the amount received in ${dest.currency}`);
        const destRate = await this.rate(tx, dest.currency, input.transactionDate, dest.currency === cash.currency ? rate : undefined);
        const destBase = toMoney(round(mul(destAmount, destRate), 4));
        const verb = move?.label ?? 'Transfer';
        lines.push(
          { account: { id: dest.ledgerAccountId }, amount: destBase, currency: dest.currency, exchangeRate: destRate, foreignAmount: dest.currency !== this.base ? destAmount : undefined, description: `${verb} from ${cash.name}` },
          { account: { id: cash.ledgerAccountId }, amount: neg(amountBase), currency: cash.currency, exchangeRate: rate, foreignAmount: foreign ? neg(input.amount) : undefined, description: `${verb} to ${dest.name}` },
        );
        const fx = dec(amountBase).minus(destBase);
        if (!fx.eq(0)) lines.push({ account: { key: 'fx_gain_loss' }, amount: fx, description: 'Exchange difference on transfer' });
      } else {
        if (!input.counterAccountId) throw new BusinessRuleError('Choose the account on the other side of this transaction');
        const sign = input.transactionType === 'receipt' ? 1 : -1;
        lines.push(
          { account: { id: cash.ledgerAccountId }, amount: dec(amountBase).times(sign), currency: cash.currency, exchangeRate: rate, foreignAmount: foreign ? dec(input.amount).times(sign) : undefined, description: input.description },
          { account: { id: input.counterAccountId }, amount: dec(amountBase).times(-sign), description: input.description },
        );
      }
      const txn = await repo.insertTransaction({ transactionNo: no, transactionType: input.transactionType, cashAccountId: cash.id, counterCashAccountId: input.counterCashAccountId ?? null, counterAccountId: input.counterAccountId ?? null, transactionDate: input.transactionDate, amount: toMoney(input.amount), currency: cash.currency, exchangeRate: rate, amountBase, reference: input.reference ?? null, description: input.description, createdBy: this.scope.tenant.userId });
      const entry = await new PostingService(tx, this.scope).post({ date: input.transactionDate, entryType: 'system', description: `${no}: ${input.description}`, source: { type: 'cash_transaction', id: txn.id, event: 'posted', ref: no }, lines });
      await repo.setTransactionEntry(txn.id, entry?.id ?? null);
      await audit(tx, this.scope, { action: `cash.${input.transactionType}`, entityType: 'cash_transaction', entityId: txn.id, summary: `${no}: ${input.transactionType} ${input.amount} ${cash.currency} — ${input.description}` });
      return txn;
    });
  }

  async transactions(cashAccountId: string, from: string, to: string) {
    const acc = await this.repo().find(cashAccountId);
    if (!acc) throw new NotFoundError('Cash account');
    return this.repo().ledgerLines(acc.ledgerAccountId, from, to);
  }

  // Bank reconciliation -------------------------------------------------
  async startReconciliation(input: { cashAccountId: string; statementDate: string; statementBalance: string }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const acc = await loadCashAccount(tx, this.orgId, input.cashAccountId);
      const open = await repo.openReconciliation(acc.id);
      if (open) return open;
      return repo.insertReconciliation({ cashAccountId: acc.id, statementDate: input.statementDate, statementBalance: toMoney(input.statementBalance), createdBy: this.scope.tenant.userId });
    });
  }

  async reconciliation(id: string) {
    const repo = this.repo();
    const rec = await repo.findReconciliation(id);
    if (!rec) throw new NotFoundError('Reconciliation');
    const acc = (await repo.find(rec.cashAccountId))!;
    const lines = await repo.reconciliationLines(id, acc, this.base, rec.statementDate);
    const prior = await repo.priorCleared(id, acc, this.base);
    const clearedNow = lines.filter((l) => l.reconciliationId).reduce((s, l) => s.plus(l.amount as string), dec(0));
    const cleared = dec(prior).plus(clearedNow);
    return { ...rec, account: acc, lines, clearedBalance: toMoney(cleared), difference: toMoney(dec(rec.statementBalance).minus(cleared)) };
  }

  async markLines(id: string, journalLineIds: string[], cleared: boolean) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const rec = await repo.findReconciliation(id, { lock: true });
      if (!rec || rec.status !== 'in_progress') throw new BusinessRuleError('This reconciliation is not in progress');
      const acc = (await repo.find(rec.cashAccountId))!;
      for (const lineId of journalLineIds) {
        if (cleared) {
          if (!(await repo.ledgerLineOnAccount(lineId, acc.ledgerAccountId))) throw new NotFoundError('Ledger line');
          await repo.markCleared(id, lineId);
        } else {
          await repo.unmarkCleared(id, lineId);
        }
      }
    });
    return this.reconciliation(id);
  }

  async completeReconciliation(id: string) {
    const state = await this.reconciliation(id);
    if (!dec(state.difference).eq(0)) throw new BusinessRuleError(`The cleared balance differs from the statement by ${state.difference}. Clear the matching transactions or record missing bank fees/interest first.`);
    await this.scope.db.transaction(async (tx) => {
      await this.repo(tx).updateReconciliation(id, { status: 'completed', clearedBalance: state.clearedBalance, difference: '0', completedAt: new Date(), completedBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'bank.reconciled', entityType: 'bank_reconciliation', entityId: id, summary: `${state.account.name} reconciled to ${state.statementDate} (${state.statementBalance})` });
    });
    return this.reconciliation(id);
  }

  listReconciliations(cashAccountId: string) {
    return this.repo().reconciliations(cashAccountId);
  }
}
