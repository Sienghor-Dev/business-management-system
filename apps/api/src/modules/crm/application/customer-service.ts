import type { DbExecutor } from '@bms/database';
import { ConflictError, NotFoundError } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import { can, hasFeature, type ServiceScope } from '../../../shared/context';
import { toCsv } from '../../products/domain/csv';
import { CrmRepository, type CustomerValues } from '../infrastructure/crm-repository';
import { GroupRepository } from '../infrastructure/group-repository';
import { CUSTOMER_CSV_COLUMNS, parseCustomerCsv, phoneKey } from '../domain/customer-csv';

type CustomerInput = Partial<CustomerValues> & { name?: string };

/** Customer profiles (CRM, Free plan): list, profile with purchase statistics, add/edit, CSV import/export. */
export class CrmCustomerService {
  constructor(private readonly scope: ServiceScope) {}
  private repo(db: DbExecutor = this.scope.db) {
    return new CrmRepository(db, this.scope.tenant.organizationId);
  }

  list(q: Parameters<CrmRepository['list']>[0]) {
    return this.repo().list(q);
  }

  tags() {
    return this.repo().allTags();
  }

  async get(id: string, db: DbExecutor = this.scope.db) {
    const c = await this.repo(db).find(id);
    if (!c) throw new NotFoundError('Customer');
    return c;
  }

  /** Profile page: the customer, what they buy and how often, points and (with Finance) what they owe. */
  async profile(id: string) {
    const customer = await this.get(id);
    const [stats, topProducts] = await Promise.all([this.repo().stats(id), this.repo().topProducts(id)]);
    const t = this.scope.tenant;
    const loyalty = hasFeature(t, 'crm.loyalty', 'read') ? await this.repo().settings() : null;
    const { telegramChatId, telegramLinkCode: _code, ...rest } = customer;
    void _code;
    return {
      customer: { ...rest, telegramLinked: !!telegramChatId },
      groups: hasFeature(t, 'crm.groups', 'read') ? await new GroupRepository(this.scope.db, t.organizationId).groupsOf(id) : [],
      stats: hasFeature(t, 'finance.receivables', 'read') ? stats : { ...stats, balanceDue: undefined },
      topProducts,
      loyalty: loyalty ? { enabled: loyalty.enabled, points: customer.loyaltyPoints, pointValue: loyalty.pointValue } : null,
    };
  }

  /** A phone number may belong to one customer only (compared by digits). */
  private async assertPhoneFree(db: DbExecutor, phone: string | null | undefined, exceptId?: string) {
    const key = phoneKey(phone);
    if (!key.replace('+', '')) return;
    const [taken] = await this.repo(db).findByPhoneKeys([key], exceptId);
    if (taken) throw new ConflictError(`${phone} already belongs to ${taken.name}`, { customerId: taken.id });
  }

  /**
   * Add a customer. Someone who may only add customers at the till (`customers.create`) gives a name
   * and a phone number; the rest of the profile needs `customers.manage`.
   */
  async create(input: CustomerInput & { name: string }) {
    const values: CustomerInput & { name: string } = can(this.scope.tenant, 'customers.manage') ? input : { name: input.name, phone: input.phone ?? null };
    return this.scope.db.transaction(async (tx) => {
      await this.assertPhoneFree(tx, values.phone);
      const row = await this.repo(tx).insert({ ...values, phone: values.phone?.trim() || null });
      await audit(tx, this.scope, { action: 'customer.created', entityType: 'customer', entityId: row.id, summary: `Customer "${row.name}" created` });
      return row;
    });
  }

  async update(id: string, input: CustomerInput) {
    return this.scope.db.transaction(async (tx) => {
      const before = await this.get(id, tx);
      if (input.phone !== undefined) await this.assertPhoneFree(tx, input.phone, id);
      const values = input.phone !== undefined ? { ...input, phone: input.phone?.trim() || null } : input;
      const row = await this.repo(tx).update(id, values);
      await audit(tx, this.scope, { action: 'customer.updated', entityType: 'customer', entityId: id, summary: `Customer "${row.name}" updated`, changes: diff(before, values) });
      return row;
    });
  }

  /** All or nothing, like the product import: any error and nothing is saved; `dryRun` only checks. */
  async importCsv(csv: string, opts: { dryRun: boolean }) {
    const { rows, errors } = parseCustomerCsv(csv);
    return this.scope.db.transaction(async (tx) => {
      const allErrors = [...errors];
      const keys = rows.map((r) => phoneKey(r.phone)).filter((k) => k.replace('+', ''));
      const taken = new Map((await this.repo(tx).findByPhoneKeys(keys)).map((t) => [t.phoneKey, t.name]));
      for (const r of rows) {
        const owner = taken.get(phoneKey(r.phone));
        if (owner) allErrors.push({ line: r.line, message: `phone ${r.phone} already belongs to ${owner}` });
      }
      allErrors.sort((a, b) => a.line - b.line);
      const parsedWithErrors = new Set(allErrors.map((e) => e.line).filter((l) => rows.some((r) => r.line === l))).size;
      const summary = { total: rows.length + errors.length, valid: rows.length - parsedWithErrors, create: rows.length, errors: allErrors };
      if (opts.dryRun || allErrors.length) return { ...summary, imported: false };
      const repo = this.repo(tx);
      for (const { line: _l, ...r } of rows) await repo.insert(r);
      await audit(tx, this.scope, { action: 'customer.imported', entityType: 'customer', entityId: null, summary: `${rows.length} customers imported from CSV` });
      return { ...summary, imported: true };
    });
  }

  async exportCsv() {
    const rows = await this.repo().exportRows();
    const headers = [...CUSTOMER_CSV_COLUMNS, 'points', 'visits', 'total_spent', 'last_visit'];
    return toCsv(headers, rows.map((r) => headers.map((h) => r[h])));
  }
}

/**
 * A customer a till added while offline, arriving with their sale (`CustomerDirectory` for sales): the same
 * id again (a resent sale, or a second sale for them) is the same customer; a phone number someone already
 * has links the sale to that customer instead of making a second one.
 */
export const customerDirectory = {
  async ensure(tx: DbExecutor, scope: ServiceScope, c: { id: string; name: string; phone: string | null }) {
    const repo = new CrmRepository(tx, scope.tenant.organizationId);
    const same = await repo.find(c.id);
    if (same) return { id: same.id, name: same.name, created: false };
    const key = phoneKey(c.phone);
    const [owner] = key.replace('+', '') ? await repo.findByPhoneKeys([key]) : [];
    if (owner) return { id: owner.id, name: owner.name, created: false };
    const row = await repo.insert({ id: c.id, name: c.name, phone: c.phone?.trim() || null } as CustomerValues);
    await audit(tx, scope, { action: 'customer.created', entityType: 'customer', entityId: row.id, summary: `Customer "${row.name}" added at the till while offline` });
    return { id: row.id, name: row.name, created: true };
  },
};
