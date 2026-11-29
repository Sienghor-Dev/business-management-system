# Accounting rules

Double-entry, accrual basis, base (functional) currency = the organization's base currency (KHR by default). Every posted entry satisfies **Σ debit = Σ credit** — enforced by the posting service *and* by a database trigger.

## Principles

1. **One posting service.** Controllers and business services never build journal lines. They publish an event (or call the posting service with a *posting rule* and a source document); the Finance module's posting service resolves accounts from **account mappings** and posts in the same transaction as the business document.
2. **Idempotent.** Entries are unique per `(source_type, source_id, source_event)`; re-processing an event never double-posts.
3. **Immutable history.** Posted entries are never edited or deleted. Corrections are reversals (mirror entry linked through `reversal_of_id` / `reversed_by_id`) or adjusting entries.
4. **Periods.** An entry's `entry_date` must fall in an open period. Monthly periods are created on demand. Nothing may be posted on or before the end of the latest closed period (even where no period row exists), nor before the books start date once opening balances are posted (`PostingService.assertPostingDateAllowed` and the `journal_entries` trigger). A closed period rejects postings until an authorized user reopens it with a reason (audited in `accounting_period_events`); later periods must be reopened first.
5. **Entitlement-aware.** Automatic postings start when the business first uses Finance; activity before that is brought in through **opening balances** at the books start date. Once the ledger exists it keeps recording operational activity (sales, refunds, voids, stock value changes) even while Finance is lapsed and read-only, so the books stay complete on reactivation.
6. **Foreign currency.** Lines store the base-currency amount (debit/credit) and the original currency, rate and amount (`foreign_debit/credit`). Rates come from the document or the organization's rate table.

## Account mappings (posting roles)

Seeded with the Cambodia-oriented chart of accounts; administrators can remap any role to another postable account of the right type.

| Mapping key | Default account | Type |
|---|---|---|
| `cash_on_hand` | 1110 Cash on hand | asset |
| `payment_clearing` | 1130 Card & QR clearing | asset |
| `bank_default` | 1120 Bank | asset |
| `accounts_receivable` | 1200 Accounts receivable | asset |
| `inventory` | 1300 Inventory | asset |
| `inventory_in_transit` | 1310 Goods received not yet stocked | asset |
| `input_vat` | 1410 VAT recoverable (input VAT) | asset |
| `employee_advances` | 1420 Staff advances & loans | asset |
| `accounts_payable` | 2100 Accounts payable | liability |
| `output_vat` | 2210 VAT payable (output VAT) | liability |
| `withholding_tax_payable` | 2220 Withholding tax payable | liability |
| `salary_tax_payable` | 2230 Tax on salary payable | liability |
| `fringe_benefit_tax_payable` | 2231 Fringe benefit tax payable | liability |
| `social_security_payable` | 2240 NSSF contributions payable | liability |
| `salaries_payable` | 2300 Salaries payable | liability |
| `retained_earnings` | 3200 Retained earnings | equity |
| `opening_balance_equity` | 3900 Opening balance equity | equity |
| `sales_revenue` | 4100 Sales revenue | revenue |
| `sales_returns` | 4110 Sales returns & allowances | revenue (contra) |
| `other_income` | 4900 Other income | other_income |
| `cogs` | 5100 Cost of goods sold | cogs |
| `inventory_adjustment` | 5200 Inventory adjustments & shrinkage | cogs |
| `salary_expense` | 6100 Salaries & wages | expense |
| `employer_contribution_expense` | 6110 Employer social security | expense |
| `fringe_benefit_expense` | 6120 Fringe benefits & FBT | expense |
| `cash_over_short` | 6900 Cash over / short | expense |
| `fx_gain_loss` | 7100 Exchange gain / loss | other_expense |

Payment methods map to accounts: `cash` → the cash session's cash account (or `cash_on_hand`), `card`/`qr` → `payment_clearing`, `bank_transfer` → `bank_default`, `credit` → `accounts_receivable`.

## Posting rules

Amounts: *net* = after discounts, excluding VAT; *tax* = VAT; *cost* = moving-average cost from the stock ledger.

| Event | Debit | Credit |
|---|---|---|
| **Sale completed** | payment account(s) per tender (applied amount) · `accounts_receivable` for credit balance (party: customer) · `cogs` (cost) | `sales_revenue` (net) · `output_vat` or tax code's output account (tax) · `inventory` (cost) |
| **Sale voided** (same day) | reversal of the sale entry | |
| **Refund** | `sales_returns` (net) · `output_vat` (tax) · `inventory` (cost, if restocked) | `accounts_receivable` (customer, the part that cancels the open balance due) · refund payment account (the rest) · `cogs` (cost, if restocked) |
| **Stock receipt / adjustment / count / damage / loss** (value change ≠ 0) | increase: `inventory` · decrease: `inventory_adjustment` | increase: `inventory_adjustment` (opening stock: `opening_balance_equity`) · decrease: `inventory` |
| **Stock transfer** | — (same inventory account; value moves at source average cost) | |
| **Purchase posted** | `inventory` (landed cost of received qty) · `inventory_in_transit` (landed cost of unreceived qty) · `input_vat` (recoverable VAT; non-recoverable VAT is capitalized) | `accounts_payable` (total, party: supplier) |
| **Later purchase receipt** | `inventory` | `inventory_in_transit` |
| **Purchase return** | `accounts_payable` (net + VAT) | `inventory` (at moving average) · `input_vat` (VAT) · difference (purchase price variance) → `inventory_adjustment` |
| **Supplier bill payment** | `accounts_payable` | cash/bank account · FX difference → `fx_gain_loss` |
| **Expense approved** (accrual) | category's expense account (net + non-recoverable VAT) · `input_vat` (recoverable VAT) | `accounts_payable` (total − withholding, party: supplier) · `withholding_tax_payable` (withholding) |
| **Expense payment** | `accounts_payable` | cash/bank account |
| **Paid-on-the-spot expense** | both entries above, posted together — the accrual and the settlement are distinct events | |
| **Cash receipt / payment** | cash/bank / counter account | counter account / cash/bank |
| **Account transfer** | destination cash/bank | source cash/bank (FX difference → `fx_gain_loss`) |
| **Cash register pay-in / pay-out** | cash / counter account | counter account / cash |
| **Cash closing variance** | shortage: `cash_over_short` · overage: cash | shortage: cash · overage: `cash_over_short` |
| **Customer payment** | cash/bank | `accounts_receivable` (party: customer) |
| **Payroll approved** (accrual) | `salary_expense` (gross earnings) · `employer_contribution_expense` · `fringe_benefit_expense` (FBT, employer-borne) · reimbursements to their accounts | `salaries_payable` (net pay) · `salary_tax_payable` · `fringe_benefit_tax_payable` · `social_security_payable` (employee + employer) · `employee_advances` (loan/advance repayments) · other deduction accounts |
| **Payroll paid** | `salaries_payable` | cash/bank |
| **Salary advance / loan disbursed** | `employee_advances` | cash/bank |
| **Opening balances** | as entered (+ `inventory` from opening valuation) | as entered (+ `opening_balance_equity` for inventory) |
| **Year-end close** | each revenue / other income account (to zero) | each COGS / expense / other expense account (to zero) · net to `retained_earnings` |

## Inventory costing

* Default and initial method: **moving weighted average per product per location** (`finance_settings.costing_method = 'weighted_average'`). The engine is a pure module (`inventory/domain/costing.ts`) designed to accept FIFO layers later without changing callers.
* Receipts with cost update the average; issues and sales leave at the current average; returns and voids re-enter at the **original** issue cost so a void is value-neutral.
* Stock received before Finance (Free package) has zero value until an **opening inventory valuation** assigns unit costs (Dr inventory, Cr opening balance equity).
* `products.last_purchase_cost` is informational. Profit always uses the ledger cost, never the latest purchase price.

## Opening balances

* Entered as a draft batch with an as-of date (books start date). Lines per account, plus inventory valuation per product/location.
* Validation before posting: Σ debit = Σ credit; AR/AP lines carry a party; inventory lines value existing quantities. Discrepancies are reported line by line — the system **never** silently plugs a difference. A user may explicitly choose to post the difference to opening balance equity.
* Posting creates one `opening` entry and locks the batch.

## Period closing checklist

1. No draft journal entries in the period.
2. Bank reconciliations completed for every bank account up to period end (warning).
3. Open cash register sessions closed and approved.
4. Inventory valuation report reviewed (ledger inventory balance = Σ stock value).
5. Trial balance balanced.
6. Close → status `closed`, snapshot of checklist and trial balance stored in `accounting_period_events`. Year-end period additionally posts the closing entry.
Reopening requires `periods.reopen`, a reason, and is audited.

## Reports

All financial statements are computed from posted `journal_lines` (never from operational tables), filtered by `entry_date`, grouped by account type. Operational "sales totals" (Free package) are explicitly not profit.
