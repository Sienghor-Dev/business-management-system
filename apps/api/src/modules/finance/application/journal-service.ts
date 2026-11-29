import { NotFoundError, dec, toBusinessDate } from '@bms/shared';
import { audit } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { PostingService } from './posting-service';
import { JournalReadRepository, LedgerRepository, type JournalListQuery } from '../infrastructure/ledger-repository';

export class JournalService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }

  async createManual(input: { entryDate: string; description: string; entryType: 'manual' | 'adjustment'; lines: { accountId: string; debit: string; credit: string; description?: string | null; partyType?: 'customer' | 'supplier' | 'employee' | null; partyId?: string | null }[] }) {
    return this.scope.db.transaction(async (tx) => {
      const posted = await new PostingService(tx, this.scope).post({
        date: input.entryDate,
        entryType: input.entryType,
        description: input.description,
        lines: input.lines.map((l) => ({ account: { id: l.accountId }, amount: dec(l.debit).minus(l.credit), description: l.description, partyType: l.partyType, partyId: l.partyId })),
      });
      await audit(tx, this.scope, { action: 'journal.posted', entityType: 'journal_entry', entityId: posted?.id, summary: `Manual journal ${posted?.entryNo}: ${input.description}` });
      return posted;
    });
  }

  async reverse(id: string, reason: string, date?: string) {
    return this.scope.db.transaction(async (tx) => {
      const d = date ?? toBusinessDate(new Date(), this.scope.tenant.organization.timezone);
      const orig = await new LedgerRepository(tx, this.orgId).findEntry(id);
      if (!orig) throw new NotFoundError('Journal entry');
      const posted = await new PostingService(tx, this.scope).reverseEntry(id, d, `Reversal of ${orig.entryNo}: ${reason}`);
      await audit(tx, this.scope, { action: 'journal.reversed', entityType: 'journal_entry', entityId: id, summary: `${orig.entryNo} reversed by ${posted.entryNo}: ${reason}` });
      return posted;
    });
  }

  list(q: JournalListQuery) {
    return new JournalReadRepository(this.scope.db, this.orgId).list(q);
  }

  async get(id: string) {
    const e = await new JournalReadRepository(this.scope.db, this.orgId).detail(id);
    if (!e) throw new NotFoundError('Journal entry');
    return e;
  }
}
