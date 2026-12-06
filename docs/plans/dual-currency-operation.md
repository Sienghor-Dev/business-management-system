# Plan B — Dual-currency operation (USD + KHR)

Status: **proposal for review** (2026-12-06). Nothing here is built yet.
Prerequisite: Plan A (change base currency before trading) — shipped in `b13b38d`.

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
5. Default change currency at the POS: always riel, or the cashier's choice?
6. Should cashiers be allowed to **override** the day's rate at the POS, or only managers?
7. Which phases first? Recommendation: **B1 → B2 → B3**, then B4.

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
