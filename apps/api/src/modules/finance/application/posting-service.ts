import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, dec, monthRange, toMoney, type DecimalInput } from '@bms/shared';
import type { ServiceScope } from '../../../shared/context';
import { nextDocumentNumber } from '../../../shared/sequences';
import type { MappingKey } from '../domain/chart-of-accounts';
import { consolidate, finalizeLines, reverseLines, signed, type DraftLine } from '../domain/journal';
import { ensureFinanceInitialized } from '../infrastructure/finance-provisioning';
import { LedgerRepository } from '../infrastructure/ledger-repository';

export type AccountRef = { key: MappingKey } | { id: string };

export interface PostingLine {
  account: AccountRef;
  /** Signed base-currency amount: positive = debit, negative = credit. */
  amount: DecimalInput;
  description?: string | null;
  partyType?: 'customer' | 'supplier' | 'employee' | null;
  partyId?: string | null;
  taxCodeId?: string | null;
  /** Original transaction currency/amount when not the base currency. */
  currency?: string;
  exchangeRate?: string;
  foreignAmount?: DecimalInput;
}

export interface PostingRequest {
  date: string;
  entryType: 'system' | 'manual' | 'opening' | 'closing' | 'reversal' | 'adjustment';
  description: string;
  source?: { type: string; id: string; event: string; ref?: string | null };
  lines: PostingLine[];
}

export interface PostedEntry {
  id: string;
  entryNo: string;
  total: string;
}

/**
 * The single place where journal entries are created. Resolves account
 * mappings, validates balance, guarantees an open period, posts idempotently
 * per source event, and runs inside the caller's transaction.
 */
export class PostingService {
  constructor(
    private readonly tx: DbExecutor,
    private readonly scope: ServiceScope,
  ) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private get repo() {
    return new LedgerRepository(this.tx, this.orgId);
  }

  async resolveAccounts(refs: AccountRef[]): Promise<Map<string, string>> {
    const keys = [...new Set(refs.filter((r): r is { key: MappingKey } => 'key' in r).map((r) => r.key))];
    const out = new Map<string, string>();
    if (keys.length) {
      const rows = await this.repo.mappedAccounts(keys);
      for (const r of rows) out.set(`key:${r.key}`, r.accountId);
      const missing = keys.filter((k) => !out.has(`key:${k}`));
      if (missing.length) throw new BusinessRuleError(`Account mapping missing for: ${missing.join(', ')}. Configure it in Chart of accounts → Mappings.`);
    }
    const ids = [...new Set(refs.filter((r): r is { id: string } => 'id' in r).map((r) => r.id))];
    if (ids.length) {
      const rows = await this.repo.accountsById(ids);
      for (const id of ids) {
        const r = rows.find((x) => x.id === id);
        if (!r) throw new NotFoundError('Account');
        if (!r.postable) throw new BusinessRuleError(`"${r.name}" is a header account and cannot receive postings`);
        if (!r.active) throw new BusinessRuleError(`Account "${r.name}" is inactive`);
        out.set(`id:${id}`, id);
      }
    }
    return out;
  }

  /**
   * Reject a posting date that would change locked figures (audit F-03):
   * - on or before the end of the latest closed period, even if no period row exists for
   *   that date (periods close in sequence, so everything before a closed period is closed);
   * - before the books start date once opening balances are posted (those balances already
   *   contain all earlier activity).
   * The `journal_entries` trigger enforces the same rules in the database.
   */
  async assertPostingDateAllowed(date: string): Promise<void> {
    const closed = await this.repo.latestClosedPeriod();
    if (closed && date <= closed.endDate) {
      const message = date >= closed.startDate
        ? `The accounting period ${closed.name} is closed. Reopen it or post in an open period.`
        : `${date} is before ${closed.name}, which is closed: the books are locked through ${closed.endDate}. Reopen the periods or post in an open period.`;
      throw new BusinessRuleError(message, { periodId: closed.id }, 'PERIOD_CLOSED');
    }
    const booksStart = await this.repo.lockedBooksStart();
    if (booksStart && date < booksStart) {
      throw new BusinessRuleError(`Entries dated ${date} are before the books start date ${booksStart}. Opening balances already include earlier activity.`, { booksStartDate: booksStart }, 'BEFORE_BOOKS_START');
    }
  }

  /** Find or create the (monthly) accounting period for a date, without checking whether it is open. */
  async ensurePeriod(date: string): Promise<{ id: string; status: string; name: string }> {
    const period = await this.repo.periodContaining(date);
    if (period) return period;
    const [y, m] = date.split('-').map(Number) as [number, number];
    const { from, to } = monthRange(y, m);
    const name = new Intl.DateTimeFormat('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${from}T00:00:00Z`));
    await this.repo.createPeriod({ name, startDate: from, endDate: to });
    return (await this.repo.periodContaining(date))!;
  }

  /** Find or create the (monthly) accounting period for a date; reject if the date is locked. */
  async assertOpenPeriod(date: string): Promise<string> {
    await this.assertPostingDateAllowed(date);
    const period = await this.ensurePeriod(date);
    if (period.status === 'closed') throw new BusinessRuleError(`The accounting period ${period.name} is closed. Reopen it or post in an open period.`, { periodId: period.id }, 'PERIOD_CLOSED');
    return period.id;
  }

  /** A line's party must be a customer/supplier/employee of this organization, of the stated type (F-14). */
  async assertPartiesExist(lines: Pick<PostingLine, 'partyType' | 'partyId'>[]): Promise<void> {
    const byType = new Map<'customer' | 'supplier' | 'employee', Set<string>>();
    for (const l of lines) {
      if (!l.partyId) continue;
      if (!l.partyType) throw new BusinessRuleError('Choose whether the party is a customer, supplier or employee');
      byType.set(l.partyType, (byType.get(l.partyType) ?? new Set()).add(l.partyId));
    }
    for (const [type, ids] of byType) {
      const found = await this.repo.existingParties(type, [...ids]);
      if ([...ids].some((id) => !found.has(id))) throw new NotFoundError(type === 'customer' ? 'Customer' : type === 'supplier' ? 'Supplier' : 'Employee');
    }
  }

  async post(req: PostingRequest): Promise<PostedEntry | null> {
    await ensureFinanceInitialized(this.tx, this.scope);
    if (req.source) {
      const existing = await this.repo.entryForSource(req.source);
      if (existing) return { id: existing.id, entryNo: existing.entryNo, total: existing.totalDebit };
    }
    await this.assertPartiesExist(req.lines);
    const accounts = await this.resolveAccounts(req.lines.map((l) => l.account));
    const base = this.scope.tenant.organization.baseCurrency;
    const draft: DraftLine[] = req.lines.map((l) =>
      signed(accounts.get('key' in l.account ? `key:${l.account.key}` : `id:${l.account.id}`)!, l.amount, {
        description: l.description ?? null,
        partyType: l.partyType ?? null,
        partyId: l.partyId ?? null,
        taxCodeId: l.taxCodeId ?? null,
        currency: l.currency ?? base,
        exchangeRate: l.exchangeRate ?? '1',
        foreignAmount: l.foreignAmount,
      }),
    );
    const { lines, total } = finalizeLines(consolidate(draft));
    if (!lines.length) return null; // nothing to post (e.g. zero-cost stock change)
    return this.insert(req, lines, total);
  }

  private async insert(req: PostingRequest, lines: DraftLine[], total: string, reversalOfId?: string): Promise<PostedEntry> {
    await this.assertOpenPeriod(req.date);
    const entryNo = await nextDocumentNumber(this.tx, this.orgId, 'journal');
    const id = await this.repo.insertPosted(
      {
        entryNo,
        entryDate: req.date,
        entryType: req.entryType,
        sourceType: req.source?.type ?? null,
        sourceId: req.source?.id ?? null,
        sourceEvent: req.source?.event ?? null,
        sourceRef: req.source?.ref ?? null,
        description: req.description,
        currency: this.scope.tenant.organization.baseCurrency,
        totalDebit: total,
        totalCredit: total,
        reversalOfId: reversalOfId ?? null,
        createdBy: this.scope.tenant.userId,
      },
      lines,
      this.scope.tenant.userId,
    );
    return { id, entryNo, total };
  }

  /** Post a mirror entry for a source event (e.g. void) — idempotent via the reversal's own source event. */
  async reverseSource(source: { type: string; id: string; event: string }, reversalEvent: string, date: string, description: string): Promise<PostedEntry | null> {
    const original = await this.repo.entryForSource(source);
    if (!original) return null; // nothing was posted (e.g. before Finance was active)
    return this.reverseEntry(original.id, date, description, { type: source.type, id: source.id, event: reversalEvent });
  }

  async reverseEntry(entryId: string, date: string, description: string, source?: { type: string; id: string; event: string }): Promise<PostedEntry> {
    const original = await this.repo.lockEntry(entryId);
    if (!original) throw new NotFoundError('Journal entry');
    if (original.status !== 'posted') throw new BusinessRuleError('Only posted entries can be reversed');
    if (original.reversedById) throw new BusinessRuleError(`${original.entryNo} has already been reversed`);
    const lines = await this.repo.entryLines(entryId);
    const mirrored = reverseLines(
      lines.map((l) => ({
        accountId: l.accountId, debit: l.debit, credit: l.credit, description: l.description, partyType: l.partyType, partyId: l.partyId,
        taxCodeId: l.taxCodeId, currency: l.currency, exchangeRate: l.exchangeRate, foreignDebit: l.foreignDebit, foreignCredit: l.foreignCredit,
      })),
    );
    const posted = await this.insert(
      { date, entryType: 'reversal', description, source: source ? { ...source, ref: original.entryNo } : undefined, lines: [] },
      mirrored,
      toMoney(dec(original.totalDebit)),
      original.id,
    );
    await this.repo.markReversed(original.id, posted.id);
    return posted;
  }
}
