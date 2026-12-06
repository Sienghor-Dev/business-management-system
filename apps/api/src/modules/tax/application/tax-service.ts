import type { DbExecutor } from '@bms/database';
import { BusinessRuleError, NotFoundError, addDays, toBusinessDate } from '@bms/shared';
import type { SourceReference } from '@bms/database/schema';
import { IncomeTaxRepository } from '../infrastructure/income-tax-repository';
import { audit, diff } from '../../../shared/audit';
import type { ServiceScope } from '../../../shared/context';
import { effectiveRates } from '../infrastructure/tax-rate-resolver';
import { TaxRepository } from '../infrastructure/tax-repository';

export class TaxService {
  constructor(private readonly scope: ServiceScope) {}
  private get orgId() {
    return this.scope.tenant.organizationId;
  }
  private repo(db: DbExecutor = this.scope.db) {
    return new TaxRepository(db, this.orgId);
  }

  async overview() {
    const repo = this.repo();
    const today = toBusinessDate(new Date(), this.scope.tenant.organization.timezone);
    const [profile, codes, rates, withholding, schemes, brackets, contributions] = await Promise.all([
      repo.profile(), repo.codes(), repo.rates(), repo.withholdingRules(), repo.salarySchemes(), repo.salaryBrackets(), repo.contributionSchemes(),
    ]);
    const current = await effectiveRates(this.scope.db, this.orgId, codes.map((c) => c.id), today);
    return {
      profile,
      codes: codes.map((c) => ({ ...c, currentRate: current.get(c.id) ?? null, history: rates.filter((r) => r.taxCodeId === c.id) })),
      withholding,
      salarySchemes: schemes.map((s) => ({ ...s, brackets: brackets.filter((b) => b.schemeId === s.id) })),
      contributions,
    };
  }

  async updateProfile(input: { taxpayerClass: 'small' | 'medium' | 'large' | 'unregistered'; vatRegistered: boolean; vatNumber?: string | null; pricesIncludeTax: boolean; defaultSalesTaxCodeId?: string | null; defaultPurchaseTaxCodeId?: string | null; registrationDate?: string | null }) {
    await this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      for (const id of [input.defaultSalesTaxCodeId, input.defaultPurchaseTaxCodeId].filter(Boolean) as string[]) {
        if (!(await repo.findCode(id))) throw new NotFoundError('Tax code');
      }
      if (input.vatRegistered && !input.vatNumber) throw new BusinessRuleError('Enter the VAT registration number (VATTIN)');
      const before = await repo.profile();
      const values = { ...input, vatNumber: input.vatNumber ?? null, registrationDate: input.registrationDate ?? null };
      await repo.saveProfile(values);
      await audit(tx, this.scope, { action: 'tax.profile_updated', entityType: 'tax_profile', entityId: this.orgId, summary: `Tax profile updated (VAT ${input.vatRegistered ? 'registered' : 'not registered'})`, changes: before ? diff(before as unknown as Record<string, unknown>, values) : values });
    });
    return this.overview();
  }

  async createCode(input: { code: string; name: string; treatment: 'standard' | 'zero_rated' | 'exempt' | 'out_of_scope'; appliesTo: 'sales' | 'purchases' | 'both'; inputRecoverable: boolean; description?: string | null; active: boolean; rate?: string; effectiveFrom?: string; legalReference?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const { rate, effectiveFrom, legalReference, ...code } = input;
      const row = await repo.insertCode({ ...code, taxType: 'vat', outputAccountId: await repo.mappedAccount('output_vat'), inputAccountId: await repo.mappedAccount('input_vat') });
      await repo.insertRate({ taxCodeId: row.id, rate: rate ?? '0', effectiveFrom: effectiveFrom ?? '2000-01-01', legalReference: legalReference ?? null, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'tax.code_created', entityType: 'tax_code', entityId: row.id, summary: `Tax code ${row.code} created at ${rate ?? '0'}%` });
      return row;
    });
  }

  /** New effective-dated rate; the previous open-ended rate is closed the day before. History is kept. */
  async addRate(taxCodeId: string, input: { rate: string; effectiveFrom: string; legalReference?: string | null; notes?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = this.repo(tx);
      const code = await repo.findCode(taxCodeId);
      if (!code) throw new NotFoundError('Tax code');
      const rates = await repo.rates(taxCodeId);
      if (rates.some((r) => r.effectiveFrom >= input.effectiveFrom)) throw new BusinessRuleError('A rate already starts on or after this date. Rates can only be added going forward.');
      const prev = rates[0];
      if (prev && !prev.effectiveTo) await repo.closeRate(prev.id, addDays(input.effectiveFrom, -1));
      const row = await repo.insertRate({ taxCodeId, rate: input.rate, effectiveFrom: input.effectiveFrom, legalReference: input.legalReference ?? null, notes: input.notes ?? null, createdBy: this.scope.tenant.userId });
      await audit(tx, this.scope, { action: 'tax.rate_added', entityType: 'tax_code', entityId: taxCodeId, summary: `${code.code}: ${input.rate}% from ${input.effectiveFrom}${prev ? ` (was ${prev.rate}%)` : ''}` });
      return row;
    });
  }

  /**
   * Add an NSSF (contribution scheme) version going forward (Phase 8, F-05/F-11). The previous open
   * version ends the day before; earlier versions are never edited, so historical payrolls keep the
   * rates they were calculated with. Every new version starts as pending adviser verification.
   */
  async addContributionVersion(code: string, input: { employeeRate: string; employerRate: string; wageFloor?: string | null; wageCeiling?: string | null; effectiveFrom: string; legalReference: string; sourceReferences?: SourceReference[]; notes?: string | null }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = new IncomeTaxRepository(tx, this.orgId);
      const versions = await repo.contributionVersions(code);
      const latest = versions[0];
      if (!latest) throw new NotFoundError('Contribution scheme');
      if (versions.some((v) => v.effectiveFrom >= input.effectiveFrom)) throw new BusinessRuleError('A version already starts on or after this date. Versions can only be added going forward.');
      const open = versions.find((v) => !v.effectiveTo || v.effectiveTo >= input.effectiveFrom);
      if (open) await repo.updateContribution(open.id, { effectiveTo: addDays(input.effectiveFrom, -1) });
      const row = await repo.insertContribution({
        code, name: latest.name, currency: latest.currency, appliesTo: latest.appliesTo, reducesTaxableSalary: latest.reducesTaxableSalary, calculationMethod: latest.calculationMethod,
        employeeRate: input.employeeRate, employerRate: input.employerRate, wageFloor: input.wageFloor ?? null, wageCeiling: input.wageCeiling ?? null,
        effectiveFrom: input.effectiveFrom, legalReference: input.legalReference, sourceReferences: input.sourceReferences ?? [], notes: input.notes ?? null,
        verificationStatus: 'pending_adviser_verification', createdBy: this.scope.tenant.userId,
      });
      await audit(tx, this.scope, {
        action: 'tax.contribution_version_added', entityType: 'contribution_scheme', entityId: row.id,
        summary: `${code}: employee ${input.employeeRate}% / employer ${input.employerRate}% from ${input.effectiveFrom} (was ${Number(latest.employeeRate)}% / ${Number(latest.employerRate)}%)`,
        changes: { previous: open ? { id: open.id, effectiveTo: { from: open.effectiveTo, to: addDays(input.effectiveFrom, -1) } } : null, added: row },
      });
      return row;
    });
  }

  /** Record the outcome of an adviser review of one version. Audited with who and when. */
  async setContributionVerification(id: string, input: { status: 'verified' | 'pending_adviser_verification'; note: string }) {
    return this.scope.db.transaction(async (tx) => {
      const repo = new IncomeTaxRepository(tx, this.orgId);
      const before = await repo.contribution(id);
      if (!before) throw new NotFoundError('Contribution scheme');
      const verified = input.status === 'verified';
      const row = await repo.updateContribution(id, { verificationStatus: input.status, verificationNote: input.note, verifiedBy: verified ? this.scope.tenant.userId : null, verifiedAt: verified ? new Date() : null });
      await audit(tx, this.scope, {
        action: 'tax.contribution_verification', entityType: 'contribution_scheme', entityId: id,
        summary: `${before.code} from ${before.effectiveFrom}: ${verified ? 'verified' : 'marked pending verification'} — ${input.note}`,
        changes: { verificationStatus: { from: before.verificationStatus, to: input.status } },
      });
      return row;
    });
  }
}
