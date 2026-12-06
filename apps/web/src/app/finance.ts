import { computed } from 'vue';
import { api } from './api';
import { useApiQuery } from './query';
import { useSession } from './session';

export interface Account { id: string; code: string; name: string; accountType: string; subtype: string | null; parentId: string | null; normalBalance: 'debit' | 'credit'; isPostable: boolean; isSystem: boolean; active: boolean; description: string | null; debit: string; credit: string; balance: string; mappings: string[] | null }
export interface CashAccount { id: string; name: string; accountKind: 'cash' | 'bank' | 'e_wallet'; currency: string; bankName: string | null; accountNumber: string | null; isDefault: boolean; active: boolean; ledgerAccountId: string; ledgerCode: string; balanceBase: string; balance: string; reconciledTo: string | null }
export interface Supplier { id: string; code: string | null; name: string; contactName: string | null; phone: string | null; email: string | null; address: string | null; taxId: string | null; taxResidency: 'resident' | 'non_resident'; paymentTermsDays: number; currency: string | null; notes: string | null; active: boolean; balanceDue?: string; openBills?: number }
export interface TaxCode { id: string; code: string; name: string; treatment: string; appliesTo: string; inputRecoverable: boolean; active: boolean; currentRate: string | null; history: { id: string; rate: string; effectiveFrom: string; effectiveTo: string | null; legalReference: string | null }[] }

export interface SourceReference { title: string; reference: string | null; issuedOn: string | null; kind: 'primary' | 'secondary'; language: 'km' | 'en' | null; url: string | null }
export type VerificationStatus = 'pending_adviser_verification' | 'verified';
export interface ContributionVersion {
  id: string; code: string; name: string; employeeRate: string; employerRate: string; wageFloor: string | null; wageCeiling: string | null; currency: string;
  effectiveFrom: string; effectiveTo: string | null; legalReference: string | null; notes: string | null; calculationMethod: string;
  verificationStatus: VerificationStatus; sourceReferences: SourceReference[]; verifiedBy: string | null; verifiedAt: string | null; verificationNote: string | null;
}

export const ACCOUNT_TYPES = [
  { value: 'asset', label: 'Asset' },
  { value: 'liability', label: 'Liability' },
  { value: 'equity', label: 'Equity' },
  { value: 'revenue', label: 'Revenue' },
  { value: 'cogs', label: 'Cost of sales' },
  { value: 'expense', label: 'Expense' },
  { value: 'other_income', label: 'Other income' },
  { value: 'other_expense', label: 'Other expense' },
];

export function useAccounts() {
  const q = useApiQuery(['finance', 'accounts'], () => api.get<{ data: Account[] }>('/finance/accounts').then((r) => r.data));
  const postable = computed(() => (q.data.value ?? []).filter((a) => a.isPostable && a.active));
  const options = (types?: string[]) => postable.value.filter((a) => !types || types.includes(a.accountType)).map((a) => ({ value: a.id, label: `${a.code} · ${a.name}` }));
  return { ...q, postable, options };
}

export function useCashAccounts() {
  const session = useSession();
  const q = useApiQuery(['finance', 'cash-accounts'], () => api.get<{ data: CashAccount[] }>('/finance/cash-accounts').then((r) => r.data), { enabled: () => session.can(['cash.view', 'cash.manage', 'purchases.pay', 'expenses.pay', 'cash_sessions.operate']) });
  const options = computed(() => (q.data.value ?? []).filter((a) => a.active).map((a) => ({ value: a.id, label: `${a.name} (${a.currency})` })));
  return { ...q, options };
}

export function useSuppliers() {
  const q = useApiQuery(['finance', 'suppliers'], () => api.get<{ data: Supplier[] }>('/finance/suppliers').then((r) => r.data));
  const options = computed(() => (q.data.value ?? []).filter((s) => s.active).map((s) => ({ value: s.id, label: s.name })));
  return { ...q, options };
}

export function useTax() {
  return useApiQuery(['finance', 'tax'], () =>
    api.get<{ data: { profile: Record<string, unknown> | null; codes: TaxCode[]; withholding: { id: string; code: string; name: string; rate: string; payeeResidency: string; active: boolean; legalReference: string | null }[]; salarySchemes: { id: string; code: string; name: string; method: string; flatRate: string | null; dependentAllowance: string; effectiveFrom: string; legalReference: string | null; notes: string | null; brackets: { lowerBound: string; upperBound: string | null; rate: string }[] }[]; contributions: ContributionVersion[] } }>('/finance/tax').then((r) => r.data),
  );
}

export const today = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
