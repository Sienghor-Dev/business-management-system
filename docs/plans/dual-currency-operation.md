# Plan B — Dual-currency operation (USD + KHR)

Status: **B1–B6 built** (2026-12-06): Plan B is complete. Tax-adviser decisions 1–4 remain open (see below). Tax-adviser decisions 1–4 are still open.
Prerequisite: Plan A (change base currency before trading) — shipped in `b13b38d`.

### What B1–B3 delivered

* **Rates both ways.** One saved rate ("1 USD = 4,100 KHR") answers either direction (1 ÷ rate, 10 decimals);
  when both directions are saved, the more recent wins. Conversions that need precision use the saved
  direction (e.g. dollars → riel multiplies by 4,100 rather than dividing by 0.0002439024).
* **Today's rate at the till.** `GET /exchange-rates/today` returns the pair (dollar first), the rate, its date
  and whether this user may set it. The POS shows it; when it is not from today it turns amber, and a manager
  sets it in place. Setting a rate now needs `settings.manage` **or** `sales.discount` (managers).
* **Rate override (decision 6 → managers only).** A tender at a rate other than the saved one needs
  `sales.discount`; cashiers cannot choose a rate, and cannot take foreign cash when no rate exists.
* **Mixed tender and change (decision 5 → riel by default, cashier can switch).** Cash in both currencies on
  one sale; change in riel, dollars, or whole dollars + riel (`changeIn: 'KHR' | 'USD' | 'split'`). Riel
  moves in 100 ៛ steps (dong in 1,000 ₫): the change handed back is rounded to the nearest step and the
  difference (`sales.change_rounding`) is posted to Cash over / short (6900). Change is stored per currency
  in `sale_change`; the sale keeps the second currency and its rate for the receipt.
* **Receipts** show the total in both currencies with the rate, each tender in its currency, and the change
  per currency ("$4 + 1,800 ៛").
* **A drawer per currency.** `cash_session_currencies` holds float, expected, counted, variance and the
  closing rate per currency. Opening a register creates the second drawer and, the first time, a
  "Cash on hand (KHR/USD)" cash account with its own ledger account. Pay-ins/outs name a drawer. Closing
  needs a count for every drawer that expects cash; each variance is valued at today's rate and posted to
  that drawer's account against Cash over / short. Session totals are the drawers valued in base currency.
* **Ledger.** Cash tendered posts gross to the drawer of its currency (foreign amount kept); change leaves
  the drawer it came from; lines net per drawer. Sales before this release keep their original form, and
  the migration backfills their change rows and one base-currency drawer per existing session.
* **Tests.** `apps/api/test/dual-currency.test.ts` (rates, permissions, mixed tender, split change,
  void, per-currency close and ledger agreement), `sales/domain/change.test.ts`, and the browser test
  `e2e/dual-currency.spec.ts` (dollar shop: set rate at the till → open with $ and ៛ floats → sell for
  $10 + 20,500 ៛ → change 8,200 ៛ → count both drawers).

### What B4 delivered

* **Price currency per product.** A product is priced in the base currency or the business's other cash
  currency (`products.currency`; the product form has a "Price in" choice, CSV import/export a `currency`
  column). Variants follow their product: switching a product's currency converts the variants' own prices
  at today's rate, and a variant's currency cannot be changed on its own. An import without the column
  keeps each existing product's currency.
* **At the till** each line is converted to the sale currency at the day's rate (saved direction, so $2.50
  at 4,100 = 10,250 ៛ exactly; 5,000 ៛ in a dollar shop = $1.22) and rounded to the sale currency's minor
  unit. Selling it without a rate is refused with a clear message. Sale lines keep the original price and
  currency (`sale_lines.price_currency`, `original_unit_price`) for receipts and audit; a price typed at the
  till is in the sale currency and is a price change (needs `sales.discount`).
* **VAT, discounts and promotions** work on the converted base amounts, unchanged.
* **Changing the base currency** (Plan A) converts only prices in the old base currency; prices deliberately
  in the other currency keep it.
* Receipts and the sale page show "2 × 10,250 ៛ ($2.50)"; the POS tile shows "$2.50 ≈ 10,250 ៛"; inventory
  reports carry the price currency.
* **Tests:** six B4 cases in `apps/api/test/dual-currency.test.ts`; browser test `e2e/price-currency.spec.ts`.

### What B5 delivered

* **Revaluation per period** (Opening & closing → Accounting periods → *Revalue…*, also linked from the close
  checklist). Every foreign-currency balance on an asset or liability account (cash, bank, receivables,
  payables, other payables; not inventory, which stays at cost) is listed per account, party and currency
  with its foreign amount, book value, value at the closing rate and the difference.
* **Closing rate**: the saved rate on or before the period's last day, or a rate entered for this
  revaluation (quoted "1 USD = 4,000 KHR"). Until the tax adviser names the official rate (decision 2),
  the person closing the month enters it. Rates used are stored with each run.
* **Posting**: one adjustment entry on the period's last day (carrying amounts move, foreign amounts do
  not; parties are kept) against Exchange gain/loss (7100), and its reversal on the next day, so the next
  month-end starts from the original amounts. Running it again in the same period posts only the remaining
  difference. Closed periods are refused.
* **Close checklist** item "Foreign balances revalued at the closing rate" (only when foreign balances
  exist): ok when they are at the closing rate, a warning otherwise or when no rate exists.
* Data: `fx_revaluations` (period, date, rates, total, entry and reversal) and `fx_revaluation_lines`
  (account, party, currency, foreign balance, book balance, rate, revalued balance, adjustment);
  migration 0011.
* **Tests:** two B5 cases in `apps/api/test/dual-currency.test.ts` (saved vs entered rate, entry and
  reversal lines, re-run posts the difference, next month neutral, missing rate, permissions);
  `e2e/fx-revaluation.spec.ts`.

### What B6 delivered

* **Profit & loss and balance sheet in the other currency** (Financial reports → *Show amounts in*;
  `displayCurrency` on `/finance/reports/profit-and-loss` and `/balance-sheet`, also for PDF).
* **P&L at the average rate** of the period: the rate in force on each day (latest saved on or before it),
  averaged over the days that have one, quoted dollar first. **Balance sheet at the closing rate** (latest
  saved on or before the date). Subtotals are re-added from the converted lines; on the balance sheet the
  rounding of individual lines is shown as "Rounding on translation" in equity, so it still balances.
* Every translated statement says which rate and method were used and that the books are kept in the base
  currency. Nothing is posted or stored; tax returns, CSV exports and the ledger stay in the base currency.
* Simplification: equity is translated at the closing rate too (a strict IAS 21 presentation would keep
  equity at historical rates with a translation reserve); acceptable for a management view, noted for the
  adviser.
* **Tests:** `finance/domain/translation.test.ts`, two B6 cases in `apps/api/test/dual-currency.test.ts`,
  `e2e/report-translation.spec.ts`.
* Not translated: cash flow, aging, tax summary and the dashboard (dashboard sales already show the total in
  both currencies at the till).

**Known limits (B1–B3):** cash refunds are paid from the base-currency drawer; the second currency is fixed
per base (KHR ↔ USD, VND → USD); cash steps are fixed (100 ៛, 1,000 ₫) rather than configurable.

## Goal

Cambodian businesses price, take payment and hold cash in both US dollars and riel. The system should
support that day to day **without keeping two sets of books**.

## Principle: one ledger, many currencies

* The business keeps **one base (accounting) currency**, KHR or USD. Every journal line has a base
  amount, so the trial balance and statements always add up.
* Foreign-currency activity is recorded **at the rate of the day**, keeping the original currency,
  amount and rate on the line. The ledger already stores this
  (`journal_lines.currency`, `exchange_rate`, `foreign_debit/credit`).
* Rate movements are recognised as **exchange gain / loss** (account 7100): *realised* when foreign
  money is settled, and *unrealised* when foreign balances are revalued at month-end.

This matches CIFRS / IAS 21 (one functional currency). Two parallel ledgers were rejected: as rates
move they cannot agree, and one of them would still have to be the official books.

## What exists today

| Area | Today |
|---|---|
| Ledger lines | Store original currency, rate and foreign amount ✅ |
| Exchange rates | Dated rates per business; lookup works **only in the saved direction** (USD→KHR saved ≠ KHR→USD found) ⚠️ |
| POS | Sale is in base currency. A KHR business can take **USD cash** at the stored rate, change given in KHR ✅. A **USD business has no riel-cash input** ❌ |
| Cash drawer | One drawer, one currency: foreign cash is counted into the base-currency figure, so a mixed drawer cannot be reconciled ❌ |
| Cash / bank accounts | Have a currency; transfers between currencies post exchange differences ✅ |
| Purchases / supplier bills | Can be in USD; payments post realised exchange differences ✅ |
| Products | One price, in base currency ❌ |
| Receipts | Base currency only ❌ |
| Month-end | No revaluation of foreign balances ❌ |
| Reports | Base currency only ❌ |

## Phases

Each phase ships on its own, with API tests and a browser test, and is usable without the later ones.

### B1. Exchange-rate foundation (~2 days)
* Rate lookup falls back to the **inverse** of a saved rate (1 ÷ rate), so one "1 USD = 4,100 KHR" entry
  serves both directions everywhere: POS, purchases, payroll.
* **Today's rate** prompt when a register is opened, if no rate is set for today; the cashier or manager
  confirms it.
* Rate shown in the POS header and stored on each sale (already stored per payment).
* Optional: mark a rate as the **official tax rate** for the month (see decisions).

### B2. Dual-currency POS and receipts (~2–3 days)
* Cash tendered in **both** currencies in either base: e.g. a $12.50 sale paid "$10 + 10,500៛".
* **Change currency** chosen at checkout, defaulting to riel for small change. Riel change is rounded to
  the nearest 100៛ (configurable), with the rounding posted to cash over/short.
* Receipts show the total in **both currencies** and the rate used.
* Fixes the USD-business gap above.

### B3. Per-currency cash drawers (~3–4 days)
* A register session holds a **float, expected cash, counted cash and variance per currency**
  (new `cash_session_currencies` rows).
* Foreign cash posts to a **foreign cash account** (e.g. "Cash on hand — USD"), with the base amount at
  the sale rate and the USD amount kept.
* Closing asks for a count per currency. Each variance is converted at the closing rate for approval.
* Bank deposits from the drawer per currency reuse the existing cash-transfer flow.

### B4. Prices in either currency (~3–4 days)
* A product (and variant) has a **price currency**: USD or KHR.
* At the POS each line is converted to the sale's base amount at the day's rate. Sale lines keep the
  original price and currency for audit and receipts.
* VAT is computed on the base amounts. Whether VAT must be computed in KHR is a tax decision; see below.
* Import/export and the product form get a currency selector. Price lists show both currencies.

### B5. Month-end revaluation of foreign balances (~2–3 days)
* At period close, revalue foreign-currency **cash, bank, receivables and payables** at the closing rate.
  Post **unrealised** exchange gain/loss, and reverse it on the first day of the next period.
* New close-checklist item: "Foreign balances revalued at the closing rate".

### B6. Reports in a second currency (~2 days)
* P&L, balance sheet and dashboards can be **viewed in the other currency**: P&L at the period's average
  rate and the balance sheet at the closing rate (IAS 21 translation). Every amount is clearly labelled as
  translated.
* Display only: the books, tax returns and exports stay in the base currency.

**Total ≈ 3 weeks.** The most valuable slice for shops is **B1–B3 (~1.5 weeks)**: correct cash handling in
both currencies. B4–B6 can follow.

## Data model changes (summary)

| Change | Phase |
|---|---|
| `findExchangeRate`: inverse fallback | B1 |
| `exchange_rates.is_official` (optional) | B1 |
| `sale_payments.change_currency`, `change_amount`; rounding line | B2 |
| `cash_session_currencies(session_id, currency, float, expected, counted, variance)` | B3 |
| `cash_sessions` → per-currency ledger accounts via `cash_accounts.currency` | B3 |
| `products.price_currency`; `sale_lines.price_currency`, `original_unit_price` | B4 |
| `fx_revaluations(period_id, account_id, party_id, foreign_balance, rate, adjustment, journal_entry_id)` | B5 |

All migrations are additive (expand/contract), consistent with the existing deployment rule.

## Decisions needed

For the **tax adviser** (added to blocker B5's review):
1. Must the books be kept in **KHR**, or may a business keep USD books, and with what approval?
   (This also decides Plan C: changing the base currency after trading has started.)
2. Which **official rate** applies to tax: the GDT/NBC daily or monthly rate? Is it required on the VAT
   return and on invoices?
3. Must VAT be **computed and shown in KHR** on tax invoices when the sale is priced in USD?
4. Is **riel rounding** of cash change (to 100៛) acceptable, and how should it be booked?

For **you (product)**:
5. ~~Default change currency at the POS~~ — **built as: riel by default, the cashier can switch** (dollars, or
   dollars + riel). Change if you prefer another default.
6. ~~Who may override the day's rate~~ — **built as: managers only** (anyone with `sales.discount`).
7. ~~Which phases first~~ — all of B1–B6 done. B5 uses an entered closing rate until decision 2 is answered.

## Out of scope

* Two parallel ledgers (rejected above).
* **Plan C**, changing the base currency after trading. It would be a period cut-over: close a month,
  convert closing balances at an agreed rate into opening balances in the new currency, and keep history
  in the old currency. Only after decision 1.
* Currencies beyond those supported (KHR, USD, VND; THB was removed on 2026-12-06). VND gets the same mechanics for free.

## Testing approach

* API tests per phase, with exact-decimal checks at real rates (e.g. 4,100 and 4,087.5) and rounding at
  both minor units (0 decimals for KHR, 2 for USD).
* A mixed-tender sale → refund → drawer close with variances in both currencies, checked against the
  ledger (cash accounts = counted drawers).
* Month-end revaluation reversal symmetry: revalue, reverse, and the net is zero.
* Browser test: a USD shop selling a riel-priced item, paid half in each currency, with change in riel.
