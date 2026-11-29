# Independent Audit Report — Business Management System (Phases 0–7)

| | |
|---|---|
| Audit date | 2026-11-29 |
| Scope | Entire repository as delivered after "Phase 7 + requirement gap review" (`docs/status.md`) |
| Auditor role | Independent architecture, accounting, security and QA review. No application code, schema, configuration or migration was changed. |
| Audit artifacts added | `docs/audits/audit-report-phase-7.md` (this file) and isolated reproduction tests in `apps/api/audit/` (excluded from `pnpm test`; see §10) |

### Phase 8 update (2026-11-30)

Owner decisions were implemented (see [`fix-tracking-phase-7.md`](fix-tracking-phase-7.md) → *Phase 8* and [`../reports/phase-8-implementation-report.md`](../reports/phase-8-implementation-report.md)):

* **F-13** — monthly prepayment of tax on income implemented as configurable, opt-in data with exemptions and annual settlement → *Resolved in code, pending adviser verification*.
* **F-16** — platform-core cycle removed (onboarding orchestrator + ports); the architecture test now allows no cycle at all → *Resolved*.
* **F-05 / F-11** — NSSF thresholds sourced, pension phase 2 (4% + 4% from Oct 2027) seeded, verification status and change history → *Resolved in code, pending adviser verification* (calculation method/wage table open).
* **F-06** — full pre-deploy gate against Cloudflare and Neon; behavioural staleness check in the staging verification → *Mitigated; not yet executed against Cloudflare*.
* **F-18** — Sentry (Worker + Vue) and Workers Issues, staging environment and pipeline → *Implemented; staging not yet executed* (no Cloudflare/Neon/Sentry credentials in this environment).
* **F-10 / F-12** — extended: explicit aging allocation; configurable self-approval and second approval.

The system remains **not production-ready**; see [`../reports/production-blockers.md`](../reports/production-blockers.md).

---

## 0. Resolution status (added 2026-11-29, after the fixes)

The original findings below are unchanged. Each now carries its resolution status; the full record (root cause, files, fix, regression test, result, remaining limitations) is in [`fix-tracking-phase-7.md`](fix-tracking-phase-7.md).

* **P1:** F-01 to F-05 resolved and covered by regression tests. F-06 mitigated (Hyperdrive created with caching disabled, deploy gate that checks the live config); the staging verification still needs a Cloudflare account.
* **P2:** F-07 to F-12 resolved. F-13 partially resolved (VAT return bases added; the monthly prepayment of tax on income needs a decision on rates).
* **P3:** F-14, F-15, F-17 resolved. F-16 partially resolved (Finance cycle removed; the platform-core cycle is documented and pinned by an architecture test). F-18 remains a go-live blocker that needs the owner's accounts.
* **Reproductions:** all 12 tests in `apps/api/audit/` now pass (previously 10 failed). They were promoted with extra cases into `apps/api/test/`; the API suite has grown from 136 to 183 tests, all passing, plus 4 / 4 E2E journeys.
* **Production readiness:** still **not production-ready** until F-06's staging check, F-18 and the tax/NSSF adviser sign-off are done.

---

## 1. Executive Summary

**Overall quality: good engineering foundation, but not yet trustworthy as an accounting system.**

The codebase is well structured, consistently uses exact decimals, has real database-level integrity controls (balanced-journal trigger, append-only ledgers, row locking), and its existing tests all pass. Tenant isolation and subscription enforcement held up under hand-built HTTP requests. The free stock & POS package works end to end.

The audit nevertheless **confirmed 10 defects by reproduction**, 6 of them High severity (P1). The most important:

1. **Partial refunds of VAT items are rejected for Finance customers** ("Unbalanced journal"). This is a routine retail operation (F-01).
2. **An unpaid credit sale can be refunded in cash** while the full receivable stays open, so the business pays out cash it never received (F-02).
3. **The period lock can be bypassed.** Entries dated before the earliest period row (for example two years back) are accepted after the books are closed (F-03).
4. **When Finance lapses and is reactivated, the ledger silently misses every sale made in between.** Revenue, COGS and inventory become wrong with no warning (F-04).
5. **NSSF health-care and occupational-risk contributions are charged on full salary** instead of the KHR 1,500,000 ceiling. Employer cost is overstated by up to about 3× for staff above the ceiling (F-05).
6. **Production Hyperdrive will cache reads for 60 s by default.** Revoked sessions, deactivated users and changed permissions keep working for up to about 75 s (F-06; configuration risk, not reproducible locally).

**No P0 (critical) defect was found.** There was no cross-tenant data exposure, no way to get unbalanced entries into the database, and no lost stock update under real concurrency.

**Recommendation:** the phase is *functionally complete but not accepted*. Fix the P1 items and turn the audit reproductions into regression tests before the next phase or any production use. **The system is not production-ready**, independent of the still-missing cloud accounts.

---

## 2. Audit Environment

| Item | Value |
|---|---|
| Commit / branch | Branch `main`, **no commits yet**: the whole tree is untracked, so there is no immutable version identifier. The audit applies to the working tree on 2026-11-29. |
| Runtime | macOS (Darwin 27.2), Node v26.10.0, pnpm 12.23.0, PostgreSQL 17 (project-local cluster on :54329), Wrangler/workerd local dev, Chromium (Playwright) |
| Environment | Local development only. No staging or production deployment exists (Hyperdrive id and R2 buckets are placeholders). |

### Commands executed

| Command | Result |
|---|---|
| `pnpm db:start` | Local PostgreSQL running |
| `pnpm typecheck` | ✅ 7 packages, 0 errors |
| `pnpm lint` | ✅ 0 errors, 2 warnings (`console.log` in two build scripts) |
| `pnpm test` | ✅ 30 package tests + 136 API tests (24 files) pass |
| `vitest run test/concurrency.pg.test.ts --reporter=verbose` | ✅ 2/2. Confirmed **executed** on real PostgreSQL (not skipped) |
| `pnpm build` | ✅ SPA + `wrangler deploy --dry-run`. Bundle 5.79 MB / **1.21 MB gzip** |
| `pnpm exec playwright test` | ✅ 4/4 journeys (free, finance+payroll, operations, finance extras) against the running dev stack |
| `vitest run -c audit/vitest.audit.config.ts` (new) | ❌ **10 failed / 2 passed**. Every failure is a confirmed defect (§10) |
| Playwright screenshot script (scratchpad, not committed) | 13 desktop, 4 mobile and 2 colour-scheme captures of the live app; 0 console errors |

### Limitations

* No production or Cloudflare runtime was available. Hyperdrive caching, real Workers CPU limits, R2, rate-limit bindings and cron execution were **not executed**; they were assessed from configuration and Cloudflare documentation.
* Cambodian tax rules were compared against secondary sources (PwC tax summaries, Acclime, HRForte and similar payroll guides). **No primary GDT/MEF/NSSF legal text was retrieved.** Legal conclusions are therefore marked as such.
* The UI was reviewed through screenshots and code, not with assistive technology or real devices.
* Purchasing, cash/bank, cash register and opening-balance logic were reviewed against the existing tests (which pass) plus selective code reading, not exhaustively re-derived.

---

## 3. Requirements Verification Matrix

Legend: **PASS** = implemented and verified (by the audit's own probe, or an existing test the auditor read and re-ran). **PARTIAL** = works but incomplete. **FAIL** = implemented incorrectly (reproduced). **MISSING** = not implemented. **UNVERIFIED** = insufficient evidence.

### A. Free Stock Management

| Requirement | Status | Evidence | Notes |
|---|---|---|---|
| Business registration & onboarding | PASS | `test/free-package.test.ts`, `e2e/free-journey.spec.ts`; audit screenshots | One-shot onboarding. Base-currency guard only checks sales (F-17) |
| Product & category management | PASS | `free-package.test.ts`; screenshots | Category tree, activation/deactivation |
| SKU & barcode | PASS | Unique indexes `products_unique_sku/barcode`; tests | |
| Product units & variants | PASS | `free-package.test.ts` (variants); foreign `unitId` rejected (audit probe) | Variants are separate SKUs (documented assumption 6) |
| Stock receiving / issuing / adjustment | PASS | `stock-ledger.ts`; `free-package.test.ts` | Single ledger entry point, `FOR UPDATE` ordered locks |
| Stock counting | PASS | `stock-count-service.ts`; tests | Variance vs stock at completion (documented) |
| Stock movement history | PASS | Append-only trigger `inventory_movements_append_only` | |
| Low-stock notifications | PASS | `stock-ledger.ts:124-133`; tests | Raised when crossing the minimum |
| Basic POS, multi-item sales | PASS | E2E + API tests; screenshots (desktop + mobile) | |
| Discounts | PASS | `sale-calculator.ts`; permission `sales.discount` enforced server-side (`sale-service.ts:46-47`) | |
| Payment recording (cash KHR/USD, card, transfer, KHQR, credit) | PASS | `applyTenders`; tests | Only cash can be over-tendered |
| Automatic stock deduction | PASS | Same transaction as sale (`sale-service.ts:77-176`); real-PG concurrency test | |
| Concurrent sale of last units | PASS | `concurrency.pg.test.ts`: 8 concurrent checkouts for 3 units → exactly 3 | |
| Duplicate / retried checkout | PARTIAL | Audit `idempotency.pg.audit.test.ts` | No duplicate sale, but concurrent retries get **409** and the POS tells the cashier the sale failed (F-09) |
| Refunds — full | PASS | Tests | |
| Refunds — partial | **FAIL** | Audit `sales-refunds.audit.test.ts` | Unbalanced journal on VAT lines (F-01); cumulative rounding loss (F-07) |
| Cancellations (void) | PARTIAL | Tests; audit `receivables.audit.test.ts` | Void allowed after customer payments (F-08) |
| Sales history & reports | PASS | `free-package.test.ts`; CSV export | |
| User & role management | PASS | `platform.test.ts`; foreign role ids rejected (audit) | Owner role assignment restricted to owner |

### B. Finance & Accounting

| Requirement | Status | Evidence | Notes |
|---|---|---|---|
| Supplier management | PASS | `finance-purchasing.test.ts` | |
| Purchase management & cost recording | PASS | `finance-purchasing.test.ts` (landed cost, partial receipts, returns, FX payments) | Reviewed via tests, not re-derived |
| Inventory valuation (moving average) | PASS | `costing.ts`; `finance-ledger.test.ts` (inventory GL = stock value) | Only weighted average exists (documented) |
| Cost of Goods Sold | PASS | Sale posting `operational-postings.ts:52-56` | Correct while Finance is continuously active. Breaks across a lapse (F-04) |
| Expense management | PASS | `finance-closing.test.ts` Scenario E | |
| Expense approval | PARTIAL | `expense-service.ts:102-129` | Creator can approve own expense; no segregation of duties (F-12) |
| Cash & bank management, payments | PASS | `cash-bank.test.ts` | Reconciliation lines verified against account |
| Chart of accounts, GL, journals | PASS | `finance-ledger.test.ts` | |
| Double-entry validation | PASS | `finalizeLines` + DB trigger `bms_journal_entry_guard` (balance, ≥2 lines, totals) | Unbalanced attempts are *rejected*, which is how F-01 surfaces |
| Opening balances | PASS | `finance-closing.test.ts` | Never silently plugged |
| Trial balance | PASS | Tests; balanced in all audit scenarios | |
| Daily cashier closing | PASS | Cash session tests (variance approval) | |
| Accounting period closing | **FAIL** | Audit `periods.audit.test.ts` | Backdating before the first period row is allowed after close (F-03) |
| Profit & Loss / Balance Sheet / Cash Flow | PARTIAL | `finance-closing.test.ts` asserts figures | Correct from the ledger. Ledger incomplete after a lapse (F-04) |
| Accounts Receivable | **FAIL** | Audit `receivables.audit.test.ts` | Cash refund of unpaid credit sale (F-02). Aging uses current balances, not as-of (F-10) |
| Accounts Payable | PARTIAL | AP aging `financial-report-queries.ts:119-137` | Aging from operational tables at current balance; opening AP lines are not aged (F-10) |
| Financial exports (CSV/PDF) | PASS | `pdf.test.ts`, E2E PDF download | Server PDFs with Khmer shaping |

### C. Payroll

| Requirement | Status | Evidence | Notes |
|---|---|---|---|
| Employee profiles, salary configuration | PASS | `payroll.test.ts` | Effective-dated compensation |
| Allowances, bonuses, overtime, deductions | PASS | `payroll.test.ts` hand-calculated figures match | |
| Salary tax (resident progressive, non-resident 20%, FBT 20%) | PASS | `salary-tax.ts`; test (3,171,153 base → 142,115 tax, matches manual calculation) | Bracket arithmetic is correct |
| NSSF contributions | **FAIL** | Audit `payroll.audit.test.ts` | Health care / occupational risk not capped (F-05); pension history mis-versioned (F-11) |
| Payroll approvals | PASS | `payroll.test.ts`; row-locked state machine (`payroll-run-service.ts:184-245`) | Approval permission enforced |
| Payslips | PASS | Tests; server PDF | |
| Salary payment & accounting integration | PASS | Balanced accrual and payment; no double posting (state guards + idempotent source keys) | Accrual amounts inherit F-05 |
| Historical payroll records | PASS | Approved runs immutable (recalculation/cancel rejected) | |
| Seniority indemnity (Cambodian Labour Law) | MISSING | Not in schema or components | Not listed in PRD; listed here for completeness |

### D. Cambodia Tax Configuration

| Requirement | Status | Evidence | Notes |
|---|---|---|---|
| Default country / KHR default | PASS | `onboardingSchema` default KHR, `Asia/Phnom_Penh` | |
| KHR & USD support | PASS | Onboarding USD verified (audit); USD cash at POS | Selling currency = base currency (documented assumption 1) |
| VAT configuration (10% standard) | PASS | `tax-provisioning.ts` | Matches law (secondary sources) |
| Input / Output VAT | PASS | Postings to 1410/2210 per tax code | |
| Tax-inclusive / exclusive | PASS | `calculateSale`; tests | |
| Exempt & zero-rated | PARTIAL | Codes exist | Zero-rated/exempt turnover is not reported anywhere (F-13) |
| Withholding tax | PASS (config) | 15% / 10% / 15% / 14% seeded, editable | Legal values unverified against primary text |
| Salary tax brackets | PASS (config) | 0/5/10/15/20% at 1.5M / 2M / 8.5M / 12.5M KHR, KHR 150,000 dependent allowance | Consistent with secondary sources; one source quotes a different first threshold, so verify with GDT |
| NSSF wage band 600,000–1,500,000 KHR | PARTIAL | Pension only | Band correct per Prakas 234/26 (secondary sources) but not applied to HC/OR (F-05) |
| Effective dates & versioning | PARTIAL | `tax_rates.effective_from`; brackets per scheme | NSSF pension seeded as one row with new values back-dated to 2022 (F-11) |
| Tax reporting | PARTIAL | `/finance/reports/tax-summary` | VAT amounts only; no taxable/zero-rated/exempt bases; no monthly 1% prepayment of income tax (F-13) |
| Legal compliance claim | N/A | Docs explicitly disclaim GDT compliance | Appropriate |

### E. SaaS Subscription & Entitlements

| Requirement | Status | Evidence | Notes |
|---|---|---|---|
| Free package assignment | PASS | Registration test | |
| Module catalog, package configuration | PASS | `catalog/modules.ts`, platform plans API | |
| Individual module purchase | PARTIAL | Manual activation by platform admin | No payment provider (documented assumption 10) |
| Trial subscriptions | PASS | Once per plan (`platform.test.ts`) | |
| Expiry handling | PASS | `entitlements.ts`, hourly cron; read-only after lapse (`platform.test.ts`) | Cron not executed on Cloudflare |
| Backend enforcement without the UI | **PASS** | Audit `security.audit.test.ts`: **every** `/finance`, `/payroll`, `/attachments` operation in the live OpenAPI document called by a Free business returns 402/403 | Strong result |
| Usage limits | PASS | `users.max` test; product/location limits in services | |
| Frontend navigation | PASS | Screenshots: locked items and trial banner | UX only, as designed |
| Downgrade preserves data | PASS | Audit lapse test: `/finance/accounts` stays readable; writes → 402 | |
| Re-activation correctness | **FAIL** | Audit `entitlement-lapse.audit.test.ts` | Ledger misses lapse-period activity (F-04) |
| Enabling Finance does not alter existing records | PASS | `finance-ledger.test.ts`: pre-Finance sales create no journals | |

### F. Multi-Tenant Security

| Requirement | Status | Evidence | Notes |
|---|---|---|---|
| Foreign-tenant reads/writes by id | PASS | `tenant-isolation.test.ts` (read & re-run) | Uniform 404/403 |
| Foreign ids inside request bodies | PASS (one gap) | Existing test + audit probes (unit, tax code, customer, location, role) | Journal `partyId` not validated (F-14, low; nothing leaks) |
| Header tampering (`X-Organization-Id`) | PASS | `platform.test.ts`; UUID check + membership lookup | |
| Platform admin separation | PASS | `requirePlatformAdmin`, `platform_admins` table | |
| CSRF | PASS | `originCheck` + SameSite=Lax HttpOnly cookies | |
| Session revocation | PASS locally / **RISK in production** | Cookie cache disabled | Hyperdrive read caching (F-06) |
| File access | PASS | Attachments through API with per-parent permission + sandbox CSP | Reviewed, cross-tenant test exists |
| Rate limiting | UNVERIFIED | Bindings configured; absent locally | Needs a Cloudflare runtime check |

---

## 4. Critical Findings

Severity: P0 critical · P1 high · P2 medium · P3 low. Reproduction tests are in `apps/api/audit/` and are written to assert the **correct** behaviour, so they fail today and should pass once each defect is fixed.

### F-01 — Partial refunds of VAT lines fail with "Unbalanced journal" · **P1** · Sales / Finance

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `apps/api/src/modules/sales/application/sale-service.ts:238-241`, `apps/api/src/modules/finance/application/operational-postings.ts:73-92`
* **Description:** Each refund line rounds `lineTotal × ratio`, `taxAmount × ratio` and `netAmount × ratio` **independently**. Their rounded values need not satisfy *net + tax = amount*. The refund journal (Dr returns = net, Dr VAT = tax, Cr cash = total) is then unbalanced, `finalizeLines` throws, and the whole refund rolls back.
* **Actual:** 3 × 5,000 KHR − 5,000 discount = 10,000 net + 1,000 VAT = 11,000. Refunding 1 unit gives `422 UNBALANCED_JOURNAL — debits 6666 ≠ credits 6667`. The same happens in USD (5.66 ≠ 5.67).
* **Expected:** Refund accepted; net + tax = amount for every refund line.
* **Reproduction:** `apps/api/audit/sales-refunds.audit.test.ts` (tests 1 and 3).
* **Business impact:** VAT-registered Finance customers cannot do common partial returns. Staff will work around it (full refund + re-sale), which distorts reports.
* **Correction:** Compute `amount` and `tax` (or `amount` and `net`) and derive the third by subtraction. Apply the same remainder logic to the final refund. Add a property test over random quantities, discounts and rates.
* **Verification:** The audit test passes, plus a randomized test asserting `net + tax == amount` and a balanced refund journal for 1,000 generated cases.

### F-02 — Unpaid credit sales can be refunded in cash; the receivable stays open · **P1** · Sales / Receivables

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `sale-service.ts:221-299` (no reference to `balanceDue`/`amountPaid`), `operational-postings.ts:85`
* **Actual:** Credit sale of 100,000 (balance due 100,000). Refunding in cash returns `201`, posts Cr Cash 100,000, and the sale still shows `balanceDue = 100,000`. The customer can receive cash *and* still be billed; cash leaves the till for goods never paid for.
* **Expected:** The refund first reduces the outstanding receivable (credit note: Cr AR); only the amount actually paid can be refunded in cash.
* **Reproduction:** `apps/api/audit/receivables.audit.test.ts` test 1.
* **Business impact:** Cash loss and overstated receivables. It is also a fraud path (a credit sale by one user, a cash refund by another with `sales.refund`).
* **Correction:** Cap the cash refund at `amountPaid − cash refunded so far`. Apply the remainder against `balanceDue` (post to `accounts_receivable` with the customer party) and update `sales.balance_due`.
* **Verification:** The audit test passes. The AR control account per customer equals the Σ `balance_due` of that customer's sales after a refund.

### F-03 — Closed periods can be bypassed by posting before the earliest period row · **P1** · Finance / Closing

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `apps/api/src/modules/finance/application/posting-service.ts:81-93` (a missing period is created as *open* for any date), `period-service.ts:57-58` (sequence check only sees existing rows)
* **Actual:** After closing the books-start month (with an opening balance), a manual journal dated **two years earlier** returns `201` (JE-000002). It changes cash and expense balances that every later closed period and balance sheet depend on.
* **Expected:** Any posting dated on or before the latest closed period end, or before `books_start_date`, is rejected (`PERIOD_CLOSED` or `BEFORE_BOOKS_START`).
* **Reproduction:** `apps/api/audit/periods.audit.test.ts`.
* **Business impact:** Closed figures and filed tax returns can change silently. The same path is open to any dated document (expenses, purchases, payments), not just manual journals.
* **Correction:** In `assertOpenPeriod`, reject dates before `books_start_date` and dates ≤ the maximum closed `end_date`. Mirror the rule in the `journal_entries` trigger.
* **Verification:** The audit test passes, plus trigger-level tests inserting directly.

### F-04 — Ledger silently misses all activity made while Finance was lapsed · **P1** · Entitlements / Finance

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `operational-postings.ts:9, 26, 67, 74, 96` (`if (!ledgerActive) return`), `subscriptions` reactivation path (no catch-up)
* **Actual:** Finance active → 1 sale posted. Subscription expired → 3 more sales (allowed, free features). Reactivated → trial balance shows revenue **5,000** (expected 20,000) and inventory GL **27,000** vs stock valuation **18,000**. No warning, no catch-up job. The opening-balance batch is already locked, so the documented catch-up path is unavailable.
* **Expected:** On reactivation, either post the missing source events (they are idempotent per source key) or force a dated "re-opening" reconciliation and block statements until it is done.
* **Reproduction:** `apps/api/audit/entitlement-lapse.audit.test.ts`.
* **Business impact:** Wrong P&L, balance sheet and VAT after any late payment or lapse, which is a normal SaaS event.
* **Correction:** Record unposted source events (an outbox) while the ledger is read-only and replay them on reactivation. Or post anyway and only restrict *viewing* (read-only should not mean "stop recording").
* **Verification:** The audit test passes. The period-close checklist reports a zero inventory difference after reactivation.

### F-05 — NSSF health-care and occupational-risk contributions ignore the wage ceiling · **P1** · Payroll / Tax config

> **Resolution (2026-11-29): ✅ Resolved (legal values per secondary sources).** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `apps/api/src/modules/tax/infrastructure/tax-provisioning.ts:71-72` (no `wageFloor`/`wageCeiling` for `NSSF-OR`, `NSSF-HC`)
* **Actual:** Employee earning 4,000,000 KHR: employer HC **104,000** and OR **32,000**.
* **Expected:** According to the current secondary sources (Prakas 234/26: contributory wage band KHR 600,000–1,500,000, applying to all three schemes), HC = 2.6 % × 1,500,000 = **39,000** and OR = 0.8 % × 1,500,000 = **12,000**. The maximum employer total is KHR 81,000. ([Acclime](https://cambodia.acclime.com/news/nssf-wage-range-rise-ahead-2027-pension-rise/), [HRForte](https://www.hrforte.com/taxtok-hrforte/cambodia-nssf-ceiling-rises-to-khr-1.5-million-what-changes-on-your-payroll))
* **Reproduction:** `apps/api/audit/payroll.audit.test.ts`.
* **Business impact:** Overstated employer expense and NSSF liability for every employee above KHR 1.5 M; wrong NSSF filings.
* **Correction:** Seed floor and ceiling on all schemes, and confirm against the NSSF Prakas text with a local adviser.
* **Verification:** The audit test passes. Add test rows below the floor, between floor and ceiling, and above the ceiling.

### F-06 — Hyperdrive query caching will serve stale auth, permission and entitlement reads in production · **P1** · Deployment / Security

> **Resolution (2026-11-29): 🟡 Mitigated — config + deploy gate; staging check needs Cloudflare account.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `apps/api/wrangler.jsonc` (single `HYPERDRIVE` binding), `docs/deployment-guide.md` step 2 (`wrangler hyperdrive create` without `--caching-disabled`), `middleware/core.ts:62-71`, `tenant-context-loader.ts`
* **Description:** Cloudflare Hyperdrive caches non-mutating queries by default (max_age 60 s + 15 s stale-while-revalidate) and **does not invalidate on writes** ([Cloudflare docs](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)). The session lookup, membership status, role permissions, entitlement snapshot and the sale idempotency lookup are all plain reads outside transactions.
* **Expected (per decisions #18 and the PRD):** Revocation, deactivation and permission changes take effect immediately.
* **Actual:** Cannot run locally (the local connection string bypasses Hyperdrive). The risk is established from configuration and documentation. A deactivated user or signed-out session can keep working for up to ~75 s, and responses after writes (e.g. `get(id)` after a void) can show pre-write data.
* **Correction:** Create the Hyperdrive config with `--caching-disabled`, or add a second uncached binding for auth, tenancy and read-after-write paths. Document this in the deployment guide.
* **Verification:** A staging test: deactivate a member and assert that the next request returns 403 within 1 s.

### F-07 — Successive partial refunds lose a minor unit · **P2** · Sales

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `sale-service.ts:238-240` (`prior` re-derives earlier refunds instead of summing what was actually refunded)
* **Actual:** Line total 10.00 (USD) refunded 1 + 1 + 1 → 3.33 + 3.33 + 3.33 = **9.99**; the sale shows `refundedTotal 9.99` with the line fully refunded. In KHR, 9,999 of 10,000.
* **Reproduction:** `sales-refunds.audit.test.ts` test 2. **Correction:** The final refund = line value − Σ previous `sale_refund_lines` amounts for that line.

### F-08 — A credit sale can be voided after customer payments, stranding them · **P2** · Sales / Receivables

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `sale-service.ts:189-196` (only `refundedTotal` blocks a void)
* **Actual:** Credit sale 100,000, customer pays 40,000, the void succeeds. The sale is `voided` with `balanceDue 60,000` and `amountPaid 40,000`; the customer's AR shows a credit of 40,000 with no refund document.
* **Reproduction:** `receivables.audit.test.ts` test 2. **Correction:** Block the void when `amountPaid > 0` on a credit sale (require a refund), or create a customer credit and refund document.

### F-09 — Duplicate checkout retries return 409 and the POS reports a false failure · **P2** · Sales / POS UX

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **Files:** `sale-service.ts:73-76` (check-then-insert outside the transaction), `apps/api/src/shared/errors.ts` (23505 → 409), `apps/web/src/modules/sales/PosView.vue:136-138`
* **Actual (real PostgreSQL):** 5 concurrent `POST /sales` with one key → statuses `[201, 409, 409, 409, 409]`; exactly one sale (correct). The POS shows *"Sale not completed — no stock was deducted"* on the 409, which is false. A cashier who rings again with a new key creates a real duplicate.
* **Reproduction:** `apps/api/audit/idempotency.pg.audit.test.ts`. **Correction:** On a unique violation of `sales_idempotency`, wait for or read the winning sale and return it (200). Optionally store a request hash and reject key reuse with a different body. In the POS, treat 409/network errors as "unknown — check sales history" instead of "not completed".

### F-10 — AR/AP aging use current balances and only operational documents · **P2** · Finance reports

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `apps/api/src/modules/finance/infrastructure/financial-report-queries.ts:103-137`
* **Description (verified by code inspection):** `asOf` filters only the document date; `balance_due` is *today's* value, so payments made after `asOf` are deducted from a historical aging. Opening-balance AR/AP lines and manual journals with parties never appear, so the aging total ≠ the 1200/2100 control accounts.
* **Correction:** Derive aging from journal lines by party (or apply payments with `payment_date <= asOf`). Add a reconciliation check (aging total = control account) to the close checklist.

### F-11 — NSSF pension history is not versioned · **P2** · Tax config

> **Resolution (2026-11-29): ✅ Resolved (Oct 2027 rate not seeded).** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `tax-provisioning.ts:70` — when books start before 2026-11-01 the single pension row gets `effective_from 2022-10-01` **with the new 600,000/1,500,000 band**. Payroll for Oct 2022–Oct 2026 uses the wrong band (it should be 400,000/1,200,000). The pension rate rise scheduled for 2027-10-01 is not represented. **Correction:** Seed two effective-dated rows and an explicit future row (or an admin task).

### F-12 — Expense approval has no segregation of duties · **P2** · Expenses

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `expense-service.ts:102-105` — no `createdBy !== approver` check. Anyone with both `expenses.manage` and `expenses.approve` (Accountant template, owner) approves their own expenses. **Correction:** Make self-approval a configurable policy with a default of *off* above a threshold; audit overrides.

### F-13 — Tax reporting is not sufficient for a VAT return · **P2** · Tax

> **Resolution (2026-11-29): 🟡 Partially resolved — VAT bases added; prepayment of tax on income needs a decision.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `financial-report-queries.ts:195-215` — reports VAT amounts per code only. Zero-rated, exempt and out-of-scope turnover (tax = 0) produces no tax lines, so the turnover bases a VAT return needs are not available. The monthly prepayment of tax on income is absent. **Correction:** Add taxable base per tax code and treatment (from sale/purchase lines or base-amount journal tagging).

### F-14 — Journal `partyId` is not validated · **P3** · Finance

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `posting-service.ts:95-117`; `journal-service.ts:13-23` — a manual journal accepted another tenant's customer id (and would accept any UUID) as party. **Nothing leaks:** no query joins party names through journal lines. However, subledger integrity relies on it. **Correction:** Validate that the party exists in the same organization and matches `partyType`.

### F-15 — `requires(A, B)` mixes entitlement and permission across features · **P3** · Authorization

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* **File:** `apps/api/src/middleware/tenant.ts:51-66` — passes if *any* feature is entitled and the member holds *any* permission, possibly from a different feature. Example: `requires('payroll.view', 'finance_reports.view')` (`payroll/presentation/routes.ts`). No exploitable case was found with the seeded plans. **Correction:** Require the held permission's own feature to be entitled.

### F-16 — Module coupling and dependency cycles · **P3** · Architecture

> **Resolution (2026-11-29): 🟡 Partially resolved — Finance cycle removed; platform-core cycle documented and guarded by a test.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* `finance/presentation/routes.ts` mounts the routes of tax, purchasing, cash, expenses, receivables, payroll and attachments, so Finance "owns" other modules' HTTP surface. There is a real cycle `finance ↔ payroll` (`finance-provisioning.ts:7` ↔ payroll posting). `tenancy/application` imports `access-control/infrastructure`. **Correction:** A composition root for routes and provisioning events instead of direct imports.

### F-17 — Base currency and timezone guards are incomplete · **P3** · Tenancy

> **Resolution (2026-11-29): ✅ Resolved.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* `organization-service.ts:73` checks only `sales` before changing the base currency at onboarding; stock values, purchases and journals are ignored. `updateOrganizationSchema` lets the timezone change after transactions, which shifts future `business_date` boundaries. **Correction:** Block both once any ledger or stock activity exists.

### F-18 — Operational readiness gaps · **P3 (P1 before go-live)** · Deployment

> **Resolution (2026-11-29): ⛔ Blocker — needs owner accounts; placeholder deploy guard added.** Details, regression tests and results: [fix-tracking-phase-7.md](fix-tracking-phase-7.md).


* Production `wrangler.jsonc` has placeholder Hyperdrive id and `APP_URL`. There is no error monitoring or alerting beyond Workers logs. Rate limiting, cron, backups and the restore drill have never run against Cloudflare/Neon. The status document says these need the owner's accounts — accurate, but they are blockers for production.

---

## 5. Architecture Review

**Strengths**
* Clear modular monolith: `domain / application / infrastructure / presentation` per module, enforced by `test/architecture.test.ts` (no SQL in application/presentation).
* Tenant scoping is structural: repositories extend `TenantRepository` with a bound `organizationId`.
* Pure, tested domain functions (costing, sale calculator, salary tax, entitlements).
* A single posting service with idempotent source keys; cross-module effects through in-transaction events (`modules/integrations.ts`).
* Shared contracts (`@bms/contracts` Zod) used by both API and web, with a catalog-driven permission → feature mapping.

**Weaknesses and risks**
* Routes double as controllers (decision #13), which is acceptable at this size. Several route files also contain report formatting (`closing-routes.ts`).
* Cross-module coupling (F-16). `integrations.ts` contains a raw Drizzle query, which bypasses the repository rule its own test enforces (the test only scans `application/` and `presentation/`).
* Business rules for money rounding are spread over several services (refund pro-rating, purchase allocation, expense base conversion). F-01 and F-07 show the cost. A shared "document line apportionment" helper would remove a whole class of defects.
* Commercial concern: no git history exists, so there is no traceability of what each phase changed.

**Centralised concerns**

| Concern | Status |
|---|---|
| Money | ✅ `@bms/shared` big.js helpers |
| Errors | ✅ centralised |
| Logging | ✅ centralised logger with redaction |
| Validation | ✅ Zod contracts |
| Permissions & entitlements | ✅ `requires()` + `UiPermissionGate`/`UiFeatureGate` |
| Theme | ✅ design tokens |
| Dates | ✅ `toBusinessDate` |
| Currency formatting | ✅ `formatMoney` |
| UI components | ✅ `@bms/ui` |
| API response shape | ✅ `ok` / `created` / `paginated` |

---

## 6. Database Integrity Review

* **Strong:** NUMERIC types everywhere for money, quantity, cost and FX. Append-only triggers on movements and audit logs. No deletes on sales/refunds. A journal trigger enforces balance, line count, totals, closed periods, immutability and postable same-tenant accounts. Tenant guard triggers on movements and balances. Gap-free document sequences via row locks.
* **Transactions:** Business documents, stock movements and journals commit atomically (a failed posting rolls back the sale — this is exactly how F-01 manifests, as a rejection rather than corruption). No partial commits were found.
* **Concurrency:** Balance rows are locked in deterministic order. Sales, refunds, voids, expenses, purchases, payroll runs and customer payments lock the parent row before checking state. Verified for stock on real PostgreSQL.
* **Gaps:**
  * The period guard only knows *existing* period rows (F-03).
  * No constraint ties `journal_lines.party_id` to a party (F-14).
  * `sales.balance_due` is not reconciled with AR (F-02, F-08).
  * The idempotency key is unique per organization, but there is no request fingerprint (F-09).
  * Only sales support idempotency; payment endpoints rely on balance checks, which stop over-payment beyond the balance but not a duplicated partial payment.
* **Minor:** On restock at original cost, the stock-ledger value (unit cost × qty, 8 dp) and the refund's `costTotal` (4 dp) can differ by 0.0001, a tiny long-run GL/stock drift (not reproduced; code inspection).

---

## 7. Security Review

| Area | Result |
|---|---|
| Tenant isolation (ids in path, header, body; lists and exports) | ✅ Existing suite re-run plus 5 new body-reference probes. Only gap: unvalidated journal party (F-14, no leak) |
| Entitlements via raw HTTP | ✅ All Finance/Payroll/Attachments operations from the live OpenAPI → 402/403 for a Free tenant |
| Authorization (RBAC) | ✅ Server-side on every route. Owner role assignable only by owner. Cannot change own roles. Password reset only for single-business users. ⚠ F-15 semantics |
| Authentication | ✅ Better Auth, min 10 chars, secure/HttpOnly/SameSite=Lax cookies in production, sessions revoked on reset, forced temporary-password change |
| CSRF | ✅ Origin / `Sec-Fetch-Site` check on state-changing requests |
| Caching / session freshness | ⚠ F-06 (Hyperdrive) |
| Secrets | ✅ Wrangler secrets / `.dev.vars` (git-ignored); no secrets found in the tree |
| Files | ✅ Private R2, type allow-list, 10 MB cap, sandbox CSP |
| Abuse | Rate-limit bindings configured (auth 20/min/IP, API 600/min/user); unverified at runtime |
| Fraud controls | ⚠ F-02 (cash refund of unpaid credit sale), F-12 (self-approval) |

---

## 8. Accounting and Business Logic Review

Worked examples (amounts in KHR unless stated). "Expected" is the auditor's independent calculation.

| Scenario | Expected | Actual | Verdict |
|---|---|---|---|
| VAT sale 3 × 2,500, 10% exclusive, cost 1,000/unit | Dr Cash 8,250 · Dr COGS 3,000 / Cr Revenue 7,500 · Cr Output VAT 750 · Cr Inventory 3,000 | Same (`finance-ledger.test.ts`) | ✅ |
| Partial refund 1 of 3, line 10,000 net + 1,000 VAT | Dr Returns 3,333 · Dr VAT 334 (or 333 + adjust) / Cr Cash 3,667 — balanced | 422 Unbalanced 6,666 ≠ 6,667 | ❌ F-01 |
| Three single refunds of a 10.00 USD line | 10.00 | 9.99 | ❌ F-07 |
| Cash refund of unpaid credit sale 100,000 | Cr AR 100,000; cash 0; balance due 0 | Cr Cash 100,000; balance due 100,000 | ❌ F-02 |
| Finance lapse with 3 sales of 5,000 (cost 3,000) | Revenue 20,000; inventory GL 18,000 | Revenue 5,000; inventory GL 27,000; stock 18,000 | ❌ F-04 |
| Salary 3,471,153, 2 dependents (resident) | base 3,171,153 → 25,000 + 10 % × 1,171,153 = 142,115 | 142,115 | ✅ |
| Non-resident 8,000,000 | 1,600,000 | 1,600,000 | ✅ |
| Employer NSSF on 4,000,000 | pension 30,000 · HC 39,000 · OR 12,000 | 30,000 · 104,000 · 32,000 | ❌ F-05 |
| Expense 1,000,000 + 10 % VAT, 15 % WHT | Dr 6290 1,000,000 · Dr 1410 100,000 / Cr AP 950,000 · Cr 2220 150,000 | Same (`finance-closing.test.ts`) | ✅ |
| Concurrent: 8 checkouts for 3 units | 3 succeed, 5 `INSUFFICIENT_STOCK`, stock 0, ledger Σ = 0 | Same (real PG) | ✅ |
| Closed month, then journal dated two years earlier | Rejected | Posted (201) | ❌ F-03 |

**Floating point:** The backend uses big.js exclusively (half-up, 12 dp). The frontend uses `Number()` only for display counts, quantities and one report footer total (`ReportsView.vue:55`). No server-side amount depends on client floats.

---

## 9. UX/UI Review

Evidence: live screenshots of dashboard, POS, products, inventory, sales, reports, expenses, journals, finance reports, closing, payroll, users and subscription at 1440×900, plus dashboard/POS/products/journals at 390×844. No console errors.

* **Strengths:** A consistent, polished visual system (shared `@bms/ui`, tokens, tabular figures, KHR ៛ formatting). Clear empty states with a next action. Trial banner and module navigation grouped by Sell / Stock / Finance. The mobile POS stacks vertically with a fixed charge bar. Light and dark tokens are generated with WCAG contrast checks; computed dark-mode colours were verified (body `rgb(2,6,23)` on `rgb(248,250,252)` text).
* **Real usability problems:**
  1. A false "Sale not completed — no stock was deducted" message on a duplicate/timeout response (F-09). This is the highest-risk UX issue, because it invites double charging.
  2. Partial-refund failures surface to staff as an accounting error ("Unbalanced journal …"), which a cashier or manager cannot act on (F-01).
  3. Date inputs use the browser locale (e.g. `11/28/2026` in an en-US browser) in a Cambodia-first product. Consider a fixed DD/MM/YYYY display (decision #15 accepted this trade-off).
  4. The long Finance sidebar (14 items) on a 900 px-high screen pushes Payroll/Settings below the fold. Consider collapsible groups.
* **Not verified:** screen-reader behaviour, keyboard-only flows end to end, reduced-motion behaviour (code support exists), and real-device performance.

---

## 10. Test Results

### Existing suites (re-run by the auditor)

| Test | Result | Evidence |
|---|---|---|
| Typecheck (7 packages) | ✅ Pass | `pnpm typecheck` |
| Lint | ✅ Pass (2 warnings) | `pnpm lint` |
| Package unit/component tests | ✅ 30/30 | `pnpm test` |
| API integration/API tests (PGlite) | ✅ 136/136 (24 files) | `pnpm test` |
| Real-PostgreSQL concurrency | ✅ 2/2, executed (not skipped) | verbose reporter |
| Production build / Worker dry-run | ✅ 1.21 MB gzip | `pnpm build` |
| Playwright E2E (Workers runtime + Vite) | ✅ 4/4 | `pnpm exec playwright test` |

### Audit reproductions (`apps/api/audit/`, run with `pnpm --filter @bms/api exec vitest run -c audit/vitest.audit.config.ts`)

These files are **not** included in `pnpm test` (the default config includes only `src/**` and `test/**`), so CI is unaffected. Each asserts the correct behaviour; promote each to `test/` once its fix lands. `idempotency.pg.audit.test.ts` resets the local `bms_test` database, like the existing concurrency suite.

| Test | Result | Finding |
|---|---|---|
| `sales-refunds` — partial refund, discounted VAT line (USD) | ❌ 422 UNBALANCED_JOURNAL 5.66 ≠ 5.67 | F-01 |
| `sales-refunds` — partial refund, discounted VAT line (KHR) | ❌ 422 UNBALANCED_JOURNAL 6,666 ≠ 6,667 | F-01 |
| `sales-refunds` — 3 single refunds return the full line | ❌ 9.99 of 10.00 | F-07 |
| `receivables` — cash refund of unpaid credit sale | ❌ cash paid out, balance due unchanged | F-02 |
| `receivables` — void after customer payment | ❌ void accepted (200) | F-08 |
| `periods` — posting before books start after a close | ❌ 201 JE-000002 | F-03 |
| `entitlement-lapse` — ledger after lapse/reactivation | ❌ revenue 5,000 vs 20,000; inventory 27,000 vs 18,000 | F-04 |
| `payroll` — employer HC/OR at ceiling | ❌ 104,000 / 32,000 vs 39,000 / 12,000 | F-05 |
| `idempotency.pg` — concurrent same-key checkout | ❌ [201, 409, 409, 409, 409] (one sale, correct stock) | F-09 |
| `security` — foreign party in manual journal | ❌ 201 (no leak) | F-14 |
| `security` — foreign ids in product/sale/transfer/user bodies | ✅ rejected | — |
| `security` — every Finance/Payroll/Attachments operation as Free tenant | ✅ all 402/403 | — |

**Quality of existing tests:** Above average. The scenario tests assert journal lines per account, hand-calculated payroll figures, trial-balance balance and stock = ledger. They do not cover multi-step partial refunds, credit-sale corrections, lapse/reactivation, posting before books start, or contribution ceilings — exactly where the defects are. There is no randomized or property-based testing of rounding.

---

## 11. Missing Features

| Item | Note |
|---|---|
| Ledger catch-up after Finance reactivation | F-04 |
| Credit notes for credit-sale refunds; customer credit balances / refunds | F-02, F-08 |
| VAT return bases (taxable / zero-rated / exempt turnover); monthly prepayment of income tax | F-13 |
| Seniority indemnity payments (Cambodian Labour Law) | Not in scope of PRD; common for Cambodian payroll |
| Segregation-of-duties policy for approvals | F-12 |
| Payment provider for subscriptions | Documented assumption 10 |
| FIFO costing | Documented decision 23; only weighted average |
| Error monitoring and alerting | F-18 |
| Idempotency on payment endpoints | §6 |
| Production deployment (Neon, Hyperdrive, R2, secrets, domain) | Requires owner's accounts |

---

## 12. Recommended Fix Priority

**P0 — none confirmed.**

**P1 — fix before the next phase**
1. F-01 Partial VAT refunds unbalanced
2. F-02 Cash refund of unpaid credit sales
3. F-03 Period-lock bypass before books start
4. F-04 Ledger gap after Finance lapse/reactivation
5. F-05 NSSF HC/OR ceiling
6. F-06 Hyperdrive caching (deployment configuration + guide)

**P2**
7. F-09 Idempotent replay on race + POS message
8. F-07 Refund remainder rounding
9. F-08 Void after customer payments
10. F-10 Aging as-of and control-account reconciliation
11. F-11 NSSF pension versioning
12. F-12 Self-approval policy
13. F-13 VAT return bases

**P3**
14. F-14 Party validation
15. F-15 `requires()` semantics
16. F-16 Module cycles
17. F-17 Currency/timezone guards
18. F-18 Monitoring and deployment placeholders (P1 at go-live)

---

## 13. Final Assessment

* **Overall assessment:** A well-engineered, cleanly structured codebase with genuine defence-in-depth (DB triggers, row locks, exact decimals) and strong tenant/entitlement enforcement. Previous completion reports were accurate about *what exists* and about green test suites. They overstated *correctness*: partial refunds, credit-sale corrections, period locking, subscription lapses and NSSF calculation produce wrong or blocked results in realistic scenarios.
* **Critical blockers:** F-01 to F-06 (P1). There are no P0 items.
* **Phase completion recommendation:** Phases 0–7 are **functionally complete but not accepted**. Close the P1 findings and convert the `apps/api/audit/` reproductions into regression tests. Also make an initial git commit, so future audits reference an immutable version.
* **Ready for the next phase?** Not until the P1 items are fixed. Building more features on the refund, receivables and posting paths would compound the defects.
* **Safe for production?** **No.** Besides the P1 defects, the system has never run on Cloudflare/Neon. Hyperdrive caching, rate limiting, cron, backups and restore are unverified, and the tax/NSSF configuration needs sign-off by a Cambodian tax adviser against primary GDT/NSSF texts.

### Sources consulted for legal/platform assumptions
* [Acclime — Cambodia raises NSSF wage range ahead of 2027 pension rate rise](https://cambodia.acclime.com/news/nssf-wage-range-rise-ahead-2027-pension-rise/)
* [HRForte — Cambodia NSSF ceiling is KHR 1.5 million](https://www.hrforte.com/taxtok-hrforte/cambodia-nssf-ceiling-rises-to-khr-1.5-million-what-changes-on-your-payroll)
* [PwC Worldwide Tax Summaries — Cambodia, taxes on personal income](https://taxsummaries.pwc.com/Cambodia/Individual/Taxes-on-personal-income)
* [Cloudflare — Hyperdrive query caching](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)
