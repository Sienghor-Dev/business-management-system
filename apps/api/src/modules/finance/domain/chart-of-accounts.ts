import type { AccountType } from '@bms/database/schema';

export const MAPPING_KEYS = [
  'cash_on_hand', 'bank_default', 'payment_clearing', 'accounts_receivable', 'inventory', 'inventory_in_transit', 'input_vat',
  'employee_advances', 'accounts_payable', 'output_vat', 'withholding_tax_payable', 'salary_tax_payable', 'fringe_benefit_tax_payable',
  'social_security_payable', 'salaries_payable', 'retained_earnings', 'opening_balance_equity', 'sales_revenue', 'sales_returns',
  'other_income', 'cogs', 'inventory_adjustment', 'salary_expense', 'employer_contribution_expense', 'fringe_benefit_expense',
  'cash_over_short', 'fx_gain_loss', 'tips_payable',
  // Phase 8 (F-13): prepayment of tax on income and annual settlement.
  'income_tax_prepaid', 'income_tax_prepayment_payable', 'income_tax_payable', 'income_tax_expense',
] as const;
export type MappingKey = (typeof MAPPING_KEYS)[number];

export interface AccountTemplate {
  code: string;
  name: string;
  type: AccountType;
  subtype?: string;
  parent?: string;
  header?: boolean;
  /** Contra accounts carry the opposite normal balance of their type. */
  normal?: 'debit' | 'credit';
  mapping?: MappingKey;
}

export const NORMAL_BALANCE: Record<AccountType, 'debit' | 'credit'> = {
  asset: 'debit', liability: 'credit', equity: 'credit', revenue: 'credit', cogs: 'debit', expense: 'debit', other_income: 'credit', other_expense: 'debit',
};

/** Cambodia-oriented starting chart of accounts (editable per business). */
export const CAMBODIA_COA: AccountTemplate[] = [
  { code: '1000', name: 'Assets', type: 'asset', header: true },
  { code: '1100', name: 'Cash and cash equivalents', type: 'asset', parent: '1000', header: true },
  { code: '1110', name: 'Cash on hand', type: 'asset', subtype: 'cash', parent: '1100', mapping: 'cash_on_hand' },
  { code: '1120', name: 'Bank', type: 'asset', subtype: 'bank', parent: '1100', mapping: 'bank_default' },
  { code: '1130', name: 'Card & QR clearing', type: 'asset', subtype: 'clearing', parent: '1100', mapping: 'payment_clearing' },
  { code: '1200', name: 'Accounts receivable', type: 'asset', subtype: 'receivable', parent: '1000', mapping: 'accounts_receivable' },
  { code: '1300', name: 'Inventory', type: 'asset', subtype: 'inventory', parent: '1000', mapping: 'inventory' },
  { code: '1310', name: 'Goods received not yet stocked', type: 'asset', subtype: 'inventory', parent: '1000', mapping: 'inventory_in_transit' },
  { code: '1400', name: 'Other current assets', type: 'asset', parent: '1000', header: true },
  { code: '1410', name: 'VAT recoverable (input VAT)', type: 'asset', subtype: 'tax', parent: '1400', mapping: 'input_vat' },
  { code: '1420', name: 'Staff advances & loans', type: 'asset', parent: '1400', mapping: 'employee_advances' },
  { code: '1430', name: 'Prepaid expenses', type: 'asset', parent: '1400' },
  { code: '1440', name: 'Prepayment of tax on profit', type: 'asset', subtype: 'tax', parent: '1400', mapping: 'income_tax_prepaid' },
  { code: '1500', name: 'Property, plant & equipment', type: 'asset', parent: '1000', header: true },
  { code: '1510', name: 'Furniture & equipment', type: 'asset', subtype: 'fixed_asset', parent: '1500' },
  { code: '1520', name: 'Vehicles', type: 'asset', subtype: 'fixed_asset', parent: '1500' },
  { code: '1590', name: 'Accumulated depreciation', type: 'asset', subtype: 'fixed_asset', parent: '1500', normal: 'credit' },
  { code: '2000', name: 'Liabilities', type: 'liability', header: true },
  { code: '2100', name: 'Accounts payable', type: 'liability', subtype: 'payable', parent: '2000', mapping: 'accounts_payable' },
  { code: '2200', name: 'Taxes payable', type: 'liability', parent: '2000', header: true },
  { code: '2210', name: 'VAT payable (output VAT)', type: 'liability', subtype: 'tax', parent: '2200', mapping: 'output_vat' },
  { code: '2220', name: 'Withholding tax payable', type: 'liability', subtype: 'tax', parent: '2200', mapping: 'withholding_tax_payable' },
  { code: '2230', name: 'Tax on salary payable', type: 'liability', subtype: 'tax', parent: '2200', mapping: 'salary_tax_payable' },
  { code: '2231', name: 'Fringe benefit tax payable', type: 'liability', subtype: 'tax', parent: '2200', mapping: 'fringe_benefit_tax_payable' },
  { code: '2240', name: 'NSSF contributions payable', type: 'liability', parent: '2200', mapping: 'social_security_payable' },
  { code: '2250', name: 'Tax on profit payable', type: 'liability', subtype: 'tax', parent: '2200', mapping: 'income_tax_payable' },
  { code: '2251', name: 'Prepayment of tax on income payable', type: 'liability', subtype: 'tax', parent: '2200', mapping: 'income_tax_prepayment_payable' },
  { code: '2300', name: 'Salaries payable', type: 'liability', parent: '2000', mapping: 'salaries_payable' },
  { code: '2400', name: 'Customer deposits', type: 'liability', parent: '2000' },
  { code: '2410', name: 'Tips owed to staff', type: 'liability', parent: '2000', mapping: 'tips_payable' },
  { code: '2500', name: 'Loans payable', type: 'liability', subtype: 'loan', parent: '2000' },
  { code: '3000', name: 'Equity', type: 'equity', header: true },
  { code: '3100', name: "Owner's capital", type: 'equity', parent: '3000' },
  { code: '3200', name: 'Retained earnings', type: 'equity', parent: '3000', mapping: 'retained_earnings' },
  { code: '3300', name: "Owner's drawings", type: 'equity', parent: '3000', normal: 'debit' },
  { code: '3900', name: 'Opening balance equity', type: 'equity', parent: '3000', mapping: 'opening_balance_equity' },
  { code: '4000', name: 'Revenue', type: 'revenue', header: true },
  { code: '4100', name: 'Sales revenue', type: 'revenue', parent: '4000', mapping: 'sales_revenue' },
  { code: '4110', name: 'Sales returns & allowances', type: 'revenue', parent: '4000', normal: 'debit', mapping: 'sales_returns' },
  { code: '4200', name: 'Service revenue', type: 'revenue', parent: '4000' },
  { code: '4900', name: 'Other income', type: 'other_income', mapping: 'other_income' },
  { code: '5000', name: 'Cost of sales', type: 'cogs', header: true },
  { code: '5100', name: 'Cost of goods sold', type: 'cogs', parent: '5000', mapping: 'cogs' },
  { code: '5200', name: 'Inventory adjustments & shrinkage', type: 'cogs', parent: '5000', mapping: 'inventory_adjustment' },
  { code: '6000', name: 'Operating expenses', type: 'expense', header: true },
  { code: '6100', name: 'Salaries & wages', type: 'expense', parent: '6000', mapping: 'salary_expense' },
  { code: '6110', name: 'Employer social security', type: 'expense', parent: '6000', mapping: 'employer_contribution_expense' },
  { code: '6120', name: 'Fringe benefits', type: 'expense', parent: '6000', mapping: 'fringe_benefit_expense' },
  { code: '6200', name: 'Rent', type: 'expense', parent: '6000' },
  { code: '6210', name: 'Electricity', type: 'expense', parent: '6000' },
  { code: '6220', name: 'Water & utilities', type: 'expense', parent: '6000' },
  { code: '6230', name: 'Internet & telephone', type: 'expense', parent: '6000' },
  { code: '6240', name: 'Transportation', type: 'expense', parent: '6000' },
  { code: '6250', name: 'Office supplies', type: 'expense', parent: '6000' },
  { code: '6260', name: 'Repairs & maintenance', type: 'expense', parent: '6000' },
  { code: '6270', name: 'Marketing & advertising', type: 'expense', parent: '6000' },
  { code: '6280', name: 'Bank charges', type: 'expense', parent: '6000' },
  { code: '6290', name: 'Professional fees', type: 'expense', parent: '6000' },
  { code: '6300', name: 'Depreciation', type: 'expense', parent: '6000' },
  { code: '6800', name: 'Miscellaneous expenses', type: 'expense', parent: '6000' },
  { code: '6900', name: 'Cash over / short', type: 'expense', parent: '6000', mapping: 'cash_over_short' },
  { code: '7000', name: 'Other expenses', type: 'other_expense', header: true },
  { code: '7100', name: 'Exchange gain / loss', type: 'other_expense', parent: '7000', mapping: 'fx_gain_loss' },
  { code: '7900', name: 'Tax on profit expense', type: 'other_expense', parent: '7000', mapping: 'income_tax_expense' },
];

export const DEFAULT_EXPENSE_CATEGORIES: { name: string; account: string }[] = [
  { name: 'Rent', account: '6200' },
  { name: 'Electricity', account: '6210' },
  { name: 'Utilities', account: '6220' },
  { name: 'Internet', account: '6230' },
  { name: 'Transportation', account: '6240' },
  { name: 'Office supplies', account: '6250' },
  { name: 'Maintenance', account: '6260' },
  { name: 'Marketing', account: '6270' },
  { name: 'Bank charges', account: '6280' },
  { name: 'Professional fees', account: '6290' },
  { name: 'Miscellaneous expenses', account: '6800' },
];
