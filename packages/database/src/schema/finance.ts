import { sql } from 'drizzle-orm';
import { boolean, check, date, index, integer, jsonb, pgTable, primaryKey, text, uniqueIndex, uuid, type AnyPgColumn } from 'drizzle-orm/pg-core';
import { createdAt, fxRate, money, percent, pk, quantity, tstz, unitCost, updatedAt } from './_helpers';
import { user } from './identity';
import { locations, organizations } from './tenancy';
import { products } from './catalog';
import { taxCodes, withholdingTaxRules } from './tax';

export type AccountType = 'asset' | 'liability' | 'equity' | 'revenue' | 'cogs' | 'expense' | 'other_income' | 'other_expense';

export const financeSettings = pgTable('finance_settings', {
  organizationId: uuid()
    .primaryKey()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  costingMethod: text().$type<'weighted_average'>().notNull().default('weighted_average'),
  fiscalYearStartMonth: integer().notNull().default(1),
  /** First date for which this business keeps its books in the system. */
  booksStartDate: date(),
  openingBalanceEntryId: uuid(),
  /** Variance threshold (base currency) above which cash closings need manager approval. */
  cashVarianceApprovalThreshold: money().notNull().default('0'),
  /** Largest expense (base currency) a non-owner may approve when they created it. 0 = never (segregation of duties, audit F-12). */
  expenseSelfApprovalLimit: money().notNull().default('0'),
  /**
   * Phase 8: 'allowed' keeps self-approval (owner always; staff up to the limit). 'sole_approver_only'
   * refuses any self-approval while someone else can approve — sole-owner businesses still can.
   */
  selfApprovalPolicy: text().$type<'allowed' | 'sole_approver_only'>().notNull().default('allowed'),
  /** Expenses at or above this base-currency amount need two different approvers. NULL = single approval. */
  expenseSecondApprovalThreshold: money(),
  initializedAt: tstz(),
  updatedAt: updatedAt(),
});

export const accounts = pgTable(
  'accounts',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text().notNull(),
    name: text().notNull(),
    accountType: text().$type<AccountType>().notNull(),
    subtype: text(),
    parentId: uuid().references((): AnyPgColumn => accounts.id),
    normalBalance: text().$type<'debit' | 'credit'>().notNull(),
    /** Header accounts group others and cannot receive postings. */
    isPostable: boolean().notNull().default(true),
    /** System accounts are referenced by account mappings and cannot be deleted. */
    isSystem: boolean().notNull().default(false),
    currency: text(),
    description: text(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.code), index().on(t.organizationId, t.accountType)],
);

/** Controlled mapping of posting roles (e.g. "sales_revenue") to ledger accounts. */
export const accountMappings = pgTable(
  'account_mappings',
  {
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    mappingKey: text().notNull(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    updatedAt: updatedAt(),
  },
  (t) => [primaryKey({ columns: [t.organizationId, t.mappingKey] })],
);

export const accountingPeriods = pgTable(
  'accounting_periods',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    startDate: date().notNull(),
    endDate: date().notNull(),
    status: text().$type<'open' | 'closed'>().notNull().default('open'),
    closedAt: tstz(),
    closedBy: text().references(() => user.id),
    closingEntryId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.startDate), check('period_dates', sql`${t.endDate} >= ${t.startDate}`)],
);

export const accountingPeriodEvents = pgTable(
  'accounting_period_events',
  {
    id: pk(),
    periodId: uuid()
      .notNull()
      .references(() => accountingPeriods.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    action: text().$type<'close' | 'reopen'>().notNull(),
    reason: text(),
    /** Snapshot of the closing checklist and trial balance at the time of the action. */
    report: jsonb(),
    actorUserId: text()
      .notNull()
      .references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.periodId)],
);

export const journalEntries = pgTable(
  'journal_entries',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    entryNo: text().notNull(),
    entryDate: date().notNull(),
    entryType: text().$type<'manual' | 'system' | 'opening' | 'closing' | 'reversal' | 'adjustment'>().notNull(),
    /** Originating business document, e.g. ('sale', <id>, 'completed'). Unique per event → idempotent posting. */
    sourceType: text(),
    sourceId: uuid(),
    sourceEvent: text(),
    sourceRef: text(),
    description: text().notNull(),
    status: text().$type<'draft' | 'posted'>().notNull().default('draft'),
    currency: text().notNull(),
    totalDebit: money().notNull().default('0'),
    totalCredit: money().notNull().default('0'),
    reversalOfId: uuid().references((): AnyPgColumn => journalEntries.id),
    reversedById: uuid().references((): AnyPgColumn => journalEntries.id),
    postedAt: tstz(),
    postedBy: text().references(() => user.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.entryNo),
    uniqueIndex('journal_entries_source_event')
      .on(t.organizationId, t.sourceType, t.sourceId, t.sourceEvent)
      .where(sql`${t.sourceId} IS NOT NULL`),
    index().on(t.organizationId, t.entryDate),
  ],
);

export const journalLines = pgTable(
  'journal_lines',
  {
    id: pk(),
    entryId: uuid()
      .notNull()
      .references(() => journalEntries.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    description: text(),
    debit: money().notNull().default('0'),
    credit: money().notNull().default('0'),
    /** Original transaction currency and amounts, when different from base currency. */
    currency: text().notNull(),
    exchangeRate: fxRate().notNull().default('1'),
    foreignDebit: money().notNull().default('0'),
    foreignCredit: money().notNull().default('0'),
    partyType: text().$type<'customer' | 'supplier' | 'employee'>(),
    partyId: uuid(),
    taxCodeId: uuid().references(() => taxCodes.id),
    /** Copied from the entry for efficient ledger queries. */
    entryDate: date().notNull(),
  },
  (t) => [
    index().on(t.organizationId, t.accountId, t.entryDate),
    index().on(t.entryId),
    index().on(t.organizationId, t.partyType, t.partyId),
    check('journal_line_amounts', sql`${t.debit} >= 0 AND ${t.credit} >= 0 AND NOT (${t.debit} > 0 AND ${t.credit} > 0)`),
  ],
);

export const exchangeRates = pgTable(
  'exchange_rates',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    fromCurrency: text().notNull(),
    toCurrency: text().notNull(),
    rate: fxRate().notNull(),
    rateDate: date().notNull(),
    source: text().notNull().default('manual'),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.fromCurrency, t.toCurrency, t.rateDate)],
);

export const cashAccounts = pgTable(
  'cash_accounts',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    accountKind: text().$type<'cash' | 'bank' | 'e_wallet'>().notNull(),
    currency: text().notNull(),
    ledgerAccountId: uuid()
      .notNull()
      .references(() => accounts.id),
    bankName: text(),
    accountNumber: text(),
    isDefault: boolean().notNull().default(false),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.name), uniqueIndex().on(t.ledgerAccountId)],
);

export const cashTransactions = pgTable(
  'cash_transactions',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    transactionNo: text().notNull(),
    transactionType: text().$type<'receipt' | 'payment' | 'transfer' | 'deposit' | 'withdrawal'>().notNull(),
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    /** Destination account for transfers. */
    counterCashAccountId: uuid().references(() => cashAccounts.id),
    /** Ledger account on the other side for receipts/payments. */
    counterAccountId: uuid().references(() => accounts.id),
    transactionDate: date().notNull(),
    amount: money().notNull(),
    currency: text().notNull(),
    exchangeRate: fxRate().notNull().default('1'),
    amountBase: money().notNull(),
    reference: text(),
    description: text().notNull(),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.transactionNo), index().on(t.organizationId, t.cashAccountId, t.transactionDate)],
);

export const bankReconciliations = pgTable(
  'bank_reconciliations',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    statementDate: date().notNull(),
    statementBalance: money().notNull(),
    status: text().$type<'in_progress' | 'completed'>().notNull().default('in_progress'),
    clearedBalance: money(),
    difference: money(),
    completedBy: text().references(() => user.id),
    completedAt: tstz(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.cashAccountId)],
);

/** Journal lines cleared in a bank reconciliation (lines themselves are immutable). */
export const reconciledLines = pgTable('reconciled_lines', {
  journalLineId: uuid()
    .primaryKey()
    .references(() => journalLines.id),
  reconciliationId: uuid()
    .notNull()
    .references(() => bankReconciliations.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
});

/** Cash register shift used for daily cashier closing. */
export const cashSessions = pgTable(
  'cash_sessions',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sessionNo: text().notNull(),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    cashierId: text()
      .notNull()
      .references(() => user.id),
    status: text().$type<'open' | 'closed' | 'approved'>().notNull().default('open'),
    openingFloat: money().notNull(),
    openedAt: tstz().notNull().defaultNow(),
    closedAt: tstz(),
    cashSales: money(),
    cashRefunds: money(),
    payIns: money(),
    payOuts: money(),
    expectedCash: money(),
    countedCash: money(),
    variance: money(),
    denominations: jsonb().$type<Record<string, number>>(),
    closingNote: text(),
    requiresApproval: boolean().notNull().default(false),
    approvedBy: text().references(() => user.id),
    approvedAt: tstz(),
    varianceEntryId: uuid().references(() => journalEntries.id),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.sessionNo),
    uniqueIndex('cash_sessions_one_open_per_cashier').on(t.organizationId, t.cashierId).where(sql`${t.status} = 'open'`),
  ],
);

/** One drawer per currency in a register session: float, expected, counted and variance in that currency. */
export const cashSessionCurrencies = pgTable(
  'cash_session_currencies',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    sessionId: uuid()
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'cascade' }),
    currency: text().notNull(),
    /** Cash account (and so ledger account) holding this currency's cash. */
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    openingFloat: money().notNull().default('0'),
    expectedCash: money(),
    countedCash: money(),
    variance: money(),
    /** Rate used to value the variance at closing (units of base per 1 unit); 1 for the base currency. */
    closingRate: fxRate(),
    varianceBase: money(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.sessionId, t.currency), index().on(t.organizationId)],
);

export const cashSessionMovements = pgTable(
  'cash_session_movements',
  {
    id: pk(),
    sessionId: uuid()
      .notNull()
      .references(() => cashSessions.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    movementType: text().$type<'pay_in' | 'pay_out'>().notNull(),
    amount: money().notNull(),
    /** Drawer currency; NULL = the base currency (movements before dual-currency drawers). */
    currency: text(),
    counterAccountId: uuid()
      .notNull()
      .references(() => accounts.id),
    reason: text().notNull(),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.sessionId)],
);

export const customers = pgTable(
  'customers',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text(),
    name: text().notNull(),
    phone: text(),
    email: text(),
    taxId: text(),
    address: text(),
    creditLimit: money(),
    paymentTermsDays: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    /** CRM profile (Free plan). */
    birthday: date(),
    tags: text().array().notNull().default(sql`'{}'::text[]`),
    notes: text(),
    /** Loyalty points balance; the ledger is `loyalty_transactions`. May go below zero after a refund. */
    loyaltyPoints: integer().notNull().default(0),
    /** Telegram (Pro): the chat with the business's bot, once the customer pressed Start. Null = not linked. */
    telegramChatId: text(),
    telegramLinkedAt: tstz(),
    /** One-time code in the customer's personal "open in Telegram" link. */
    telegramLinkCode: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index().on(t.organizationId, t.name), index().on(t.organizationId, t.phone),
    uniqueIndex('customers_telegram_link_code').on(t.organizationId, t.telegramLinkCode).where(sql`${t.telegramLinkCode} IS NOT NULL`),
    index('customers_telegram_chat').on(t.organizationId, t.telegramChatId).where(sql`${t.telegramChatId} IS NOT NULL`),
  ],
);

export const customerPayments = pgTable(
  'customer_payments',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    paymentNo: text().notNull(),
    customerId: uuid()
      .notNull()
      .references(() => customers.id),
    saleId: uuid().notNull(),
    paymentDate: date().notNull(),
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    amount: money().notNull(),
    reference: text(),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.paymentNo), index().on(t.saleId)],
);

export const suppliers = pgTable(
  'suppliers',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    code: text(),
    name: text().notNull(),
    contactName: text(),
    phone: text(),
    email: text(),
    address: text(),
    taxId: text(),
    taxResidency: text().$type<'resident' | 'non_resident'>().notNull().default('resident'),
    paymentTermsDays: integer().notNull().default(0),
    currency: text(),
    notes: text(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [index().on(t.organizationId, t.name), uniqueIndex('suppliers_code').on(t.organizationId, t.code).where(sql`${t.code} IS NOT NULL`)],
);

/** Supplier bill for goods. Posting receives stock (or partial receipts) and recognizes the payable. */
export const purchases = pgTable(
  'purchases',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    purchaseNo: text().notNull(),
    supplierId: uuid()
      .notNull()
      .references(() => suppliers.id),
    locationId: uuid()
      .notNull()
      .references(() => locations.id),
    supplierInvoiceNo: text(),
    purchaseDate: date().notNull(),
    dueDate: date(),
    currency: text().notNull(),
    exchangeRate: fxRate().notNull().default('1'),
    pricesIncludeTax: boolean().notNull().default(false),
    status: text().$type<'draft' | 'posted' | 'cancelled'>().notNull().default('draft'),
    receiptStatus: text().$type<'not_received' | 'partial' | 'received'>().notNull().default('not_received'),
    paymentStatus: text().$type<'unpaid' | 'partial' | 'paid'>().notNull().default('unpaid'),
    subtotal: money().notNull().default('0'),
    discountTotal: money().notNull().default('0'),
    additionalCostTotal: money().notNull().default('0'),
    taxTotal: money().notNull().default('0'),
    total: money().notNull().default('0'),
    totalBase: money().notNull().default('0'),
    amountPaid: money().notNull().default('0'),
    returnedTotal: money().notNull().default('0'),
    balanceDue: money().notNull().default('0'),
    notes: text(),
    journalEntryId: uuid().references(() => journalEntries.id),
    postedAt: tstz(),
    postedBy: text().references(() => user.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.purchaseNo), index().on(t.organizationId, t.supplierId), index().on(t.organizationId, t.purchaseDate)],
);

export const purchaseLines = pgTable(
  'purchase_lines',
  {
    id: pk(),
    purchaseId: uuid()
      .notNull()
      .references(() => purchases.id, { onDelete: 'cascade' }),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    lineNo: integer().notNull(),
    productId: uuid()
      .notNull()
      .references(() => products.id),
    description: text(),
    quantity: quantity().notNull(),
    receivedQuantity: quantity().notNull().default('0'),
    returnedQuantity: quantity().notNull().default('0'),
    unitCost: unitCost().notNull(),
    discountAmount: money().notNull().default('0'),
    allocatedAdditionalCost: money().notNull().default('0'),
    taxCodeId: uuid().references(() => taxCodes.id),
    taxRate: percent().notNull().default('0'),
    taxAmount: money().notNull().default('0'),
    /** Net (excl. tax) after discount, in document currency. */
    netAmount: money().notNull(),
    lineTotal: money().notNull(),
    /** Capitalized unit cost in base currency: (net + additional costs) * rate / qty. */
    landedUnitCostBase: unitCost().notNull().default('0'),
  },
  (t) => [index().on(t.purchaseId), index().on(t.organizationId, t.productId)],
);

export const purchaseAdditionalCosts = pgTable('purchase_additional_costs', {
  id: pk(),
  purchaseId: uuid()
    .notNull()
    .references(() => purchases.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  description: text().notNull(),
  amount: money().notNull(),
});

export const purchaseReceipts = pgTable(
  'purchase_receipts',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    purchaseId: uuid()
      .notNull()
      .references(() => purchases.id),
    receiptNo: text().notNull(),
    receivedAt: tstz().notNull().defaultNow(),
    note: text(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.receiptNo), index().on(t.purchaseId)],
);

export const purchaseReceiptLines = pgTable('purchase_receipt_lines', {
  id: pk(),
  receiptId: uuid()
    .notNull()
    .references(() => purchaseReceipts.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  purchaseLineId: uuid()
    .notNull()
    .references(() => purchaseLines.id),
  productId: uuid()
    .notNull()
    .references(() => products.id),
  quantity: quantity().notNull(),
  unitCostBase: unitCost().notNull(),
});

export const purchaseReturns = pgTable(
  'purchase_returns',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    purchaseId: uuid()
      .notNull()
      .references(() => purchases.id),
    returnNo: text().notNull(),
    returnDate: date().notNull(),
    reason: text().notNull(),
    subtotal: money().notNull(),
    taxTotal: money().notNull().default('0'),
    total: money().notNull(),
    costTotalBase: money().notNull(),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.returnNo), index().on(t.purchaseId)],
);

export const purchaseReturnLines = pgTable('purchase_return_lines', {
  id: pk(),
  returnId: uuid()
    .notNull()
    .references(() => purchaseReturns.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  purchaseLineId: uuid()
    .notNull()
    .references(() => purchaseLines.id),
  productId: uuid()
    .notNull()
    .references(() => products.id),
  quantity: quantity().notNull(),
  netAmount: money().notNull(),
  taxAmount: money().notNull().default('0'),
  costBase: money().notNull(),
});

export const expenseCategories = pgTable(
  'expense_categories',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    description: text(),
    active: boolean().notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('expense_categories_unique_name').on(t.organizationId, sql`lower(${t.name})`)],
);

export const recurringExpenses = pgTable(
  'recurring_expenses',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text().notNull(),
    categoryId: uuid()
      .notNull()
      .references(() => expenseCategories.id),
    supplierId: uuid().references(() => suppliers.id),
    payeeName: text(),
    amount: money().notNull(),
    currency: text().notNull(),
    taxCodeId: uuid().references(() => taxCodes.id),
    frequency: text().$type<'weekly' | 'monthly' | 'quarterly' | 'yearly'>().notNull(),
    startDate: date().notNull(),
    endDate: date(),
    nextRunDate: date().notNull(),
    dueDays: integer().notNull().default(0),
    active: boolean().notNull().default(true),
    lastGeneratedAt: tstz(),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.active, t.nextRunDate)],
);

/**
 * Expense document. Approval recognizes the expense against Accounts Payable
 * (accrual); payments settle the payable. A paid-on-the-spot expense is the same
 * two events posted together — never one merged event.
 */
export const expenses = pgTable(
  'expenses',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    expenseNo: text().notNull(),
    categoryId: uuid()
      .notNull()
      .references(() => expenseCategories.id),
    supplierId: uuid().references(() => suppliers.id),
    payeeName: text(),
    expenseDate: date().notNull(),
    dueDate: date(),
    description: text().notNull(),
    reference: text(),
    currency: text().notNull(),
    exchangeRate: fxRate().notNull().default('1'),
    taxCodeId: uuid().references(() => taxCodes.id),
    taxRate: percent().notNull().default('0'),
    withholdingRuleId: uuid().references(() => withholdingTaxRules.id),
    withholdingAmount: money().notNull().default('0'),
    subtotal: money().notNull(),
    taxAmount: money().notNull().default('0'),
    total: money().notNull(),
    totalBase: money().notNull(),
    amountPaid: money().notNull().default('0'),
    balanceDue: money().notNull(),
    status: text().$type<'draft' | 'pending_approval' | 'approved' | 'rejected' | 'void'>().notNull().default('draft'),
    paymentStatus: text().$type<'unpaid' | 'partial' | 'paid'>().notNull().default('unpaid'),
    approvedBy: text().references(() => user.id),
    approvedAt: tstz(),
    /** First of two approvals when the second-approval threshold applies (Phase 8). */
    firstApprovedBy: text().references(() => user.id),
    firstApprovedAt: tstz(),
    /** The creator approved it (at either level) — identifiable without reading the audit log. */
    selfApproved: boolean().notNull().default(false),
    rejectionReason: text(),
    recurringExpenseId: uuid().references(() => recurringExpenses.id),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex().on(t.organizationId, t.expenseNo),
    index().on(t.organizationId, t.expenseDate),
    index().on(t.organizationId, t.status),
    uniqueIndex('expenses_recurring_once').on(t.recurringExpenseId, t.expenseDate).where(sql`${t.recurringExpenseId} IS NOT NULL`),
  ],
);

/** Payments of supplier bills (purchases) and expenses. */
export const billPayments = pgTable(
  'bill_payments',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    paymentNo: text().notNull(),
    documentType: text().$type<'purchase' | 'expense'>().notNull(),
    documentId: uuid().notNull(),
    supplierId: uuid().references(() => suppliers.id),
    paymentDate: date().notNull(),
    cashAccountId: uuid()
      .notNull()
      .references(() => cashAccounts.id),
    amount: money().notNull(),
    currency: text().notNull(),
    exchangeRate: fxRate().notNull().default('1'),
    amountBase: money().notNull(),
    reference: text(),
    journalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex().on(t.organizationId, t.paymentNo), index().on(t.organizationId, t.documentType, t.documentId)],
);

export const openingBalanceBatches = pgTable('opening_balance_batches', {
  id: pk(),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  asOfDate: date().notNull(),
  status: text().$type<'draft' | 'posted'>().notNull().default('draft'),
  notes: text(),
  journalEntryId: uuid().references(() => journalEntries.id),
  createdBy: text().references(() => user.id),
  postedBy: text().references(() => user.id),
  postedAt: tstz(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const openingBalanceLines = pgTable('opening_balance_lines', {
  id: pk(),
  batchId: uuid()
    .notNull()
    .references(() => openingBalanceBatches.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  accountId: uuid()
    .notNull()
    .references(() => accounts.id),
  debit: money().notNull().default('0'),
  credit: money().notNull().default('0'),
  partyType: text().$type<'customer' | 'supplier'>(),
  partyId: uuid(),
  description: text(),
});

/** Opening inventory valuation: quantities already on hand get a unit cost. */
export const openingBalanceInventory = pgTable('opening_balance_inventory', {
  id: pk(),
  batchId: uuid()
    .notNull()
    .references(() => openingBalanceBatches.id, { onDelete: 'cascade' }),
  organizationId: uuid()
    .notNull()
    .references(() => organizations.id, { onDelete: 'cascade' }),
  productId: uuid()
    .notNull()
    .references(() => products.id),
  locationId: uuid()
    .notNull()
    .references(() => locations.id),
  unitCost: unitCost().notNull(),
});

/**
 * Month-end revaluation of foreign-currency balances (Plan B5): balances valued at the closing rate, the
 * difference posted as unrealised exchange gain/loss on the period's last day and reversed on the next day.
 */
export const fxRevaluations = pgTable(
  'fx_revaluations',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    periodId: uuid()
      .notNull()
      .references(() => accountingPeriods.id),
    revaluationDate: date().notNull(),
    /** Closing rates used, per currency, as quoted ("1 USD = 4,100 KHR"). */
    rates: jsonb().$type<Record<string, { from: string; to: string; rate: string; source: 'saved' | 'entered' }>>().notNull(),
    totalAdjustment: money().notNull(),
    journalEntryId: uuid().references(() => journalEntries.id),
    reversalEntryId: uuid().references(() => journalEntries.id),
    createdBy: text().references(() => user.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.organizationId, t.periodId)],
);

export const fxRevaluationLines = pgTable(
  'fx_revaluation_lines',
  {
    id: pk(),
    organizationId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    revaluationId: uuid()
      .notNull()
      .references(() => fxRevaluations.id, { onDelete: 'cascade' }),
    accountId: uuid()
      .notNull()
      .references(() => accounts.id),
    partyType: text().$type<'customer' | 'supplier' | 'employee'>(),
    partyId: uuid(),
    currency: text().notNull(),
    /** Balance in `currency` and its carrying amount in base before revaluation. */
    foreignBalance: money().notNull(),
    bookBalance: money().notNull(),
    /** Units of base per 1 unit of `currency` at closing. */
    rate: fxRate().notNull(),
    revaluedBalance: money().notNull(),
    adjustment: money().notNull(),
  },
  (t) => [index().on(t.revaluationId)],
);
