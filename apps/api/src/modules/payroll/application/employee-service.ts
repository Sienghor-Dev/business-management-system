import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, gt, neg, toMoney } from '@bms/shared';
import { audit, diff } from '../../../shared/audit';
import { can, type ServiceScope } from '../../../shared/context';
import { PostingService } from '../../finance/application/posting-service';
import { loadCashAccount } from '../../finance/application/payables';
import { EmployeeRepository, type EmployeeValues } from '../infrastructure/employee-repository';

interface CompensationInput { salaryType: 'monthly' | 'daily' | 'hourly'; amount: string; currency: string; standardDaysPerMonth: number; standardHoursPerDay: number; effectiveFrom: string; note?: string | null }
type ComponentInput = Parameters<EmployeeRepository['saveComponent']>[0];

/** Bank details are sensitive: only payroll managers see them unmasked. */
const mask = (v: string | null) => (v ? `•••• ${v.slice(-4)}` : v);

export class EmployeeService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new EmployeeRepository(db, this.orgId);
  }
  private present<T extends { bankAccountNumber: string | null; idNumber: string | null }>(e: T): T {
    return can(this.scope.tenant, 'employees.manage') ? e : { ...e, bankAccountNumber: mask(e.bankAccountNumber), idNumber: mask(e.idNumber) };
  }

  list() {
    return this.repo().list();
  }

  async get(id: string, executor: DbExecutor = this.scope.db) {
    const repo = this.repo(executor);
    const e = await repo.find(id);
    if (!e) throw new NotFoundError('Employee');
    const [comp, components, loans] = await repo.related(id);
    return { ...this.present(e), compensation: comp, recurringComponents: components.map((c) => ({ ...c.r, name: c.name, code: c.code })), loans };
  }

  async create(input: EmployeeValues & { compensation?: CompensationInput }) {
    const id = await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const { compensation, ...emp } = input;
      const row = await repo.insert(emp);
      if (compensation) await repo.insertCompensation({ ...compensation, amount: toMoney(compensation.amount), employeeId: row.id, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'employee.created', entityType: 'employee', entityId: row.id, summary: `Employee ${row.employeeCode} ${row.firstName} ${row.lastName} created` });
      return row.id;
    });
    return this.get(id);
  }

  async update(id: string, input: Partial<EmployeeValues>) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const before = await repo.find(id);
      if (!before) throw new NotFoundError('Employee');
      await repo.update(id, input);
      const changes = diff(before, input);
      if (changes.bankAccountNumber) changes.bankAccountNumber = { from: mask(before.bankAccountNumber), to: mask(input.bankAccountNumber ?? null) };
      await audit(tx, this.scope, { action: 'employee.updated', entityType: 'employee', entityId: id, summary: `Employee ${before.employeeCode} updated`, changes });
    });
    return this.get(id);
  }

  async addCompensation(id: string, input: CompensationInput) {
    await this.scope.db.transaction(async (tx) => {
      await this.get(id, tx);
      await this.repo(tx).insertCompensation({ ...input, amount: toMoney(input.amount), note: input.note ?? null, employeeId: id, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'employee.compensation', entityType: 'employee', entityId: id, summary: `Compensation set to ${input.amount} ${input.currency} (${input.salaryType}) from ${input.effectiveFrom}` });
    });
    return this.get(id);
  }

  async addRecurringComponent(id: string, input: { componentId: string; amount: string; effectiveFrom: string; effectiveTo?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      await this.get(id, tx);
      const c = await this.repo(tx).findComponent(input.componentId);
      if (!c) throw new NotFoundError('Pay component');
      await this.repo(tx).insertRecurringComponent({ ...input, amount: toMoney(input.amount), effectiveTo: input.effectiveTo ?? null, employeeId: id });
      await audit(tx, this.scope, { action: 'employee.component', entityType: 'employee', entityId: id, summary: `${c.name} ${input.amount} from ${input.effectiveFrom}` });
    });
    return this.get(id);
  }

  components() {
    return this.repo().components();
  }

  async saveComponent(input: ComponentInput, id?: string) {
    return this.scope.db.transaction(async (tx) => {
      const row = await this.repo(tx).saveComponent(input, id);
      if (!row) throw new NotFoundError('Pay component');
      await audit(tx, this.scope, { action: 'pay_component.saved', entityType: 'pay_component', entityId: row.id, summary: `Pay component ${row.code} saved` });
      return row;
    });
  }

  /** Disburse a salary advance or loan: Dr Staff advances, Cr cash/bank. Repaid through payroll deductions. */
  async disburseLoan(input: { employeeId: string; loanType: 'advance' | 'loan'; principal: string; installmentAmount: string; disbursedDate: string; cashAccountId: string; note?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const emp = await this.get(input.employeeId, tx);
      const cash = await loadCashAccount(tx, this.orgId, input.cashAccountId);
      if (gt(input.installmentAmount, input.principal)) throw new BusinessRuleError('The instalment cannot exceed the amount');
      const currency = emp.compensation[0]?.currency ?? this.scope.tenant.organization.baseCurrency;
      if (currency !== this.scope.tenant.organization.baseCurrency) throw new BusinessRuleError('Advances are recorded in the base currency');
      const loan = await repo.insertLoan({ ...input, principal: toMoney(input.principal), installmentAmount: toMoney(input.installmentAmount), outstandingBalance: toMoney(input.principal), currency, note: input.note ?? null, createdBy: this.scope.tenant.userId });
      const entry = await new PostingService(tx, this.scope).post({
        date: input.disbursedDate, entryType: 'system', description: `${input.loanType === 'advance' ? 'Salary advance' : 'Staff loan'} to ${emp.firstName} ${emp.lastName}`,
        source: { type: 'employee_loan', id: loan.id, event: 'disbursed' },
        lines: [{ account: { key: 'employee_advances' }, amount: input.principal, partyType: 'employee', partyId: emp.id }, { account: { id: cash.ledgerAccountId }, amount: neg(input.principal) }],
      });
      await repo.setLoanEntry(loan.id, entry?.id ?? null);
      await audit(tx, this.scope, { action: 'employee.loan', entityType: 'employee', entityId: emp.id, summary: `${input.loanType} of ${input.principal} disbursed` });
      return loan;
    });
  }
}
