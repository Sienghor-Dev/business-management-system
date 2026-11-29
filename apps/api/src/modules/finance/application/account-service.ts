import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, ValidationError } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { MAPPING_KEYS, NORMAL_BALANCE, CAMBODIA_COA } from '../domain/chart-of-accounts';
import type { AccountType } from '@bms/database/schema';
import { AccountRepository } from '../infrastructure/account-repository';

/** Allowed account types per posting role (prevents e.g. mapping revenue to an asset). */
const MAPPING_TYPES: Record<string, AccountType[]> = Object.fromEntries(
  CAMBODIA_COA.filter((a) => a.mapping).map((a) => [a.mapping!, a.type === 'expense' || a.type === 'cogs' ? ['expense', 'cogs', 'other_expense'] : [a.type]]),
);

export class AccountService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new AccountRepository(db, this.orgId);
  }

  /** Chart of accounts with current balances (posted entries only). */
  list(asOf?: string) {
    return this.repo().withBalances(asOf);
  }

  private async validateParent(parentId: string | null | undefined, type: AccountType) {
    if (!parentId) return;
    const p = await this.repo().find(parentId);
    if (!p) throw new NotFoundError('Parent account');
    if (p.isPostable) throw new BusinessRuleError('The parent must be a header (non-posting) account');
    if (p.accountType !== type) throw new BusinessRuleError('The parent account must be of the same type');
  }

  async create(input: { code: string; name: string; accountType: AccountType; subtype?: string | null; parentId?: string | null; isPostable: boolean; description?: string | null; active: boolean }) {
    await this.validateParent(input.parentId, input.accountType);
    return this.scope.db.transaction(async (tx) => {
      const row = await this.repo(tx).insert({ ...input, normalBalance: NORMAL_BALANCE[input.accountType], parentId: input.parentId ?? null });
      await audit(tx, this.scope, { action: 'account.created', entityType: 'account', entityId: row.id, summary: `Account ${row.code} ${row.name} created` });
      return row;
    });
  }

  async update(id: string, input: Partial<{ code: string; name: string; accountType: AccountType; subtype: string | null; parentId: string | null; isPostable: boolean; description: string | null; active: boolean }>) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const acc = await repo.find(id, { lock: true });
      if (!acc) throw new NotFoundError('Account');
      const n = await repo.postingCount(id);
      if (n > 0 && ((input.accountType && input.accountType !== acc.accountType) || input.isPostable === false)) {
        throw new BusinessRuleError('Accounts with postings cannot change type or become header accounts');
      }
      if (acc.isSystem && (input.active === false || (input.accountType && input.accountType !== acc.accountType))) {
        throw new BusinessRuleError('System accounts used by posting rules cannot be deactivated or retyped. Remap the posting role first.');
      }
      if (input.parentId !== undefined) await this.validateParent(input.parentId, input.accountType ?? acc.accountType);
      const patch = { ...input, ...(input.accountType ? { normalBalance: NORMAL_BALANCE[input.accountType] } : {}) };
      const row = await repo.update(id, patch);
      await audit(tx, this.scope, { action: 'account.updated', entityType: 'account', entityId: id, summary: `Account ${row.code} updated`, changes: diff(acc, input) });
      return row;
    });
  }

  async mappings() {
    const rows = await this.repo().mappings();
    return rows.map((r) => ({ ...r, allowedTypes: MAPPING_TYPES[r.key] ?? [] }));
  }

  async updateMappings(mappings: Record<string, string>) {
    await this.scope.db.transaction(async (tx) => {
      for (const [key, accountId] of Object.entries(mappings)) {
        if (!(MAPPING_KEYS as readonly string[]).includes(key)) throw new ValidationError(`Unknown posting role ${key}`);
        const acc = await this.repo(tx).find(accountId);
        if (!acc) throw new NotFoundError('Account');
        if (!acc.isPostable || !acc.active) throw new BusinessRuleError(`${acc.code} ${acc.name} cannot receive postings`);
        if (!(MAPPING_TYPES[key] ?? []).includes(acc.accountType)) throw new BusinessRuleError(`${key} must map to an account of type ${(MAPPING_TYPES[key] ?? []).join(' / ')}`);
        await this.repo(tx).setMapping(key, accountId);
      }
      await audit(tx, this.scope, { action: 'account.mappings_updated', entityType: 'account_mapping', summary: `Posting roles remapped: ${Object.keys(mappings).join(', ')}`, changes: mappings });
    });
    return this.mappings();
  }
}
