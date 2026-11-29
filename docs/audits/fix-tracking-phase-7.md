# Fix Tracking — Independent Audit, Phases 0–7

| | |
|---|---|
| Audit report | [`audit-report-phase-7.md`](audit-report-phase-7.md) (2026-11-29) |
| Fix date | 2026-11-29 |
| Scope | All 18 findings (0 P0, 6 P1, 7 P2, 5 P3), fixed in priority order |
| Baseline before fixes | Audit reproductions `apps/api/audit/`: **10 failed / 2 passed**. API suite 136 tests / 24 files |
| Result after fixes | Audit reproductions: **12 / 12 pass**. API suite **183 tests / 36 files pass**. All package and web tests pass. E2E 4 / 4. Typecheck 7 / 7 packages. Lint 0 errors (the 2 pre-existing `console.log` warnings in build scripts remain). Production build OK (Worker 1.23 MB gzip) |

**Status legend.** *Resolved* = root cause fixed and a regression test that reproduces the original defect now passes. *Mitigated* = fixed as far as code can go; final verification needs an environment that does not exist yet. *Partially resolved* = part fixed and tested; the remainder is listed under *Remaining limitations* and needs a decision.

No finding was judged invalid. Every finding was first reproduced (the auditor's tests failed exactly as reported) or confirmed by reading the cited code.

## Summary

| ID | Sev. | Title | Status |
|---|---|---|---|
| F-01 | P1 | Partial VAT refunds rejected as unbalanced | ✅ Resolved |
| F-02 | P1 | Cash refund of an unpaid credit sale | ✅ Resolved |
| F-03 | P1 | Period lock bypassed before the earliest period | ✅ Resolved |
| F-04 | P1 | Ledger misses activity during a Finance lapse | ✅ Resolved |
| F-05 | P1 | NSSF health care / occupational risk not capped | ✅ Resolved · Phase 8: sourced thresholds, verification status — 🟡 pending adviser verification |
| F-06 | P1 | Hyperdrive caching serves stale auth reads | 🟡 Mitigated · Phase 8: full deploy gate + behavioural staging check written; **not yet run against Cloudflare** |
| F-07 | P2 | Successive partial refunds lose a minor unit | ✅ Resolved |
| F-08 | P2 | Void after customer payments strands them | ✅ Resolved |
| F-09 | P2 | Concurrent checkout retries get 409; POS reports false failure | ✅ Resolved |
| F-10 | P2 | AR/AP aging uses current balances, operational documents only | ✅ Resolved |
| F-11 | P2 | NSSF pension history not versioned | ✅ Resolved · Phase 8: 4% + 4% from Oct 2027 seeded — 🟡 pending adviser verification |
| F-12 | P2 | Expense self-approval | ✅ Resolved |
| F-13 | P2 | Tax report insufficient for a VAT return | ✅ Resolved in code (Phase 8 PToI) — 🟡 pending adviser verification |
| F-14 | P3 | Journal party not validated | ✅ Resolved |
| F-15 | P3 | `requires()` mixes entitlement and permission | ✅ Resolved |
| F-16 | P3 | Module coupling and cycles | ✅ Resolved (Phase 8: onboarding orchestrator + ports; no cycles allowed) |
| F-17 | P3 | Base currency / timezone guards incomplete | ✅ Resolved |
| F-18 | P3 (P1 at go-live) | Operational readiness gaps | ⛔ Blocker · Phase 8: Sentry, Workers Issues, staging env + pipeline implemented; **staging not executed** (needs accounts) |

Test commands used for every "Test execution result" below:

```
pnpm typecheck && pnpm lint && pnpm test && pnpm build
pnpm --filter @bms/api exec vitest run -c audit/vitest.audit.config.ts   # original reproductions
pnpm exec playwright test                                                # E2E against the dev stack
```

---

## P1

### F-01 — Partial refunds of VAT lines fail with "Unbalanced journal"

* **Original severity:** P1
* **Root cause:** `SaleService.refund` rounded `lineTotal × ratio`, `taxAmount × ratio` and `netAmount × ratio` independently. Rounded values need not satisfy *net + tax = amount*, so the refund journal (Dr returns net, Dr VAT tax, Cr tender amount) was unbalanced and `finalizeLines` rejected it. Reproduced: 422 `debits 6666 ≠ credits 6667` (KHR) and `5.66 ≠ 5.67` (USD).
* **Files changed:** `apps/api/src/modules/sales/domain/refund-apportionment.ts` (new), `apps/api/src/modules/sales/application/sale-service.ts`, `apps/api/src/modules/sales/infrastructure/sale-repository.ts`
* **Fix implemented:** One domain helper `apportionRefundLine` (the "document line apportionment" helper the audit recommended). Only amount and VAT are rounded; net = amount − VAT, so every refund line balances by construction. Earlier refunds are read as actual sums from `sale_refund_lines`, not re-derived.
* **Regression tests:** `apps/api/test/sales-refunds-receivables.test.ts` — "partial refund of a discounted VAT line posts a balanced journal (USD)" and "(KHR)": asserts 201, the exact journal lines (4110 / 2210 / 1110), then refunds the rest and asserts refunded total = sale total, output VAT fully reversed, inventory GL = stock at cost, trial balance balanced. `apps/api/src/modules/sales/domain/refund-apportionment.test.ts` — property test over 2,000 random lines (0 and 2 decimals, inclusive/exclusive tax, 0 / 7.5 / 10 % rates, random discounts and refund steps): every share has net + tax = amount, non-negative, in the currency's minor unit.
* **Test execution result:** Pass (original audit tests 1 and 3 also pass).
* **Remaining limitations:** None known.

### F-02 — Unpaid credit sales can be refunded in cash; the receivable stays open

* **Original severity:** P1
* **Root cause:** `SaleService.refund` never looked at `balance_due` / `amount_paid`; the refund posting always credited the tender account for the full refund. Reproduced: 201, Cr Cash 100,000, `balanceDue` still 100,000.
* **Files changed:** `packages/database/src/schema/sales.ts`, `packages/database/migrations/0003_refund_receivable_credit.sql`, `packages/database/migrations/0004_audit_integrity_rules.sql` (CHECK constraint), `apps/api/src/modules/sales/application/sale-service.ts`, `apps/api/src/modules/sales/infrastructure/sale-repository.ts`, `apps/api/src/modules/finance/application/operational-postings.ts`, `apps/api/src/modules/finance/infrastructure/posting-source-repository.ts`, `apps/api/src/modules/cash/infrastructure/cash-session-repository.ts`, `apps/web/src/modules/sales/SaleDetailView.vue`, `apps/web/src/app/types.ts`
* **Fix implemented:** A refund is first a credit note against the sale's open balance (`receivable_credit = min(refund, balance due)`, posted Cr AR with the customer as party, `balance_due` reduced). Only the rest is paid out by the chosen method, and never more than the customer actually paid (defensive check against earlier payouts). Database CHECK `0 ≤ receivable_credit ≤ total`. Register expected cash counts only the paid-out part. The sale page shows "X credited to balance due" and warns in the refund dialog when a balance is open.
* **Regression tests:** `sales-refunds-receivables.test.ts` — unpaid credit sale (no cash line, Cr AR 100,000, balance 0); partly paid credit sale (60,000 to AR, 40,000 cash); partial refund of a credit sale (balance 100,000 left); cash register expected cash. Each asserts the AR control account (1200) = Σ customer balance due, the reconciliation the audit asked for.
* **Test execution result:** Pass (original audit test passes).
* **Remaining limitations:** No customer credit balance / store credit document exists (audit §11). Over-refunds beyond what was paid are refused rather than turned into a customer credit.

### F-03 — Closed periods can be bypassed by posting before the earliest period row

* **Original severity:** P1
* **Root cause:** `assertOpenPeriod` only checked the period row containing the date and created a new *open* row for any date without one; the trigger checked the same way. Reproduced: journal dated two years earlier → 201.
* **Files changed:** `apps/api/src/modules/finance/application/posting-service.ts`, `apps/api/src/modules/finance/application/period-service.ts`, `apps/api/src/modules/finance/infrastructure/ledger-repository.ts`, `packages/shared/src/errors.ts` (`BEFORE_BOOKS_START`), `packages/database/migrations/0004_audit_integrity_rules.sql` (trigger)
* **Fix implemented:** `PostingService.assertPostingDateAllowed` (used by every posting): rejects dates on or before the latest closed period's end (`PERIOD_CLOSED`), and dates before the books start once opening balances are posted (`BEFORE_BOOKS_START`). Period rows are no longer created for rejected dates (`ensurePeriod` is separate). The `journal_entries` trigger enforces both rules in the database.
* **Regression tests:** `apps/api/test/period-lock.test.ts` — backdating two years after a close (422, no period row created, current month still open); a back-dated customer payment (other document types are covered too); books-start rule with no closed period; reopen restores posting; and two trigger tests that insert directly with SQL, bypassing the application.
* **Test execution result:** Pass (original audit test passes). E2E period close/reopen journey passes.
* **Remaining limitations:** Before opening balances are posted the books start is provisional, so back-dated entries are still accepted (deliberate — decision #29).

### F-04 — Ledger silently misses all activity made while Finance was lapsed

* **Original severity:** P1
* **Root cause:** Operational postings returned early unless `finance.ledger` had *write* access, so sales/refunds/voids/stock changes during a lapse were never posted and nothing replayed them. Reproduced: revenue 5,000 vs 20,000; inventory GL 27,000 vs stock 18,000.
* **Files changed:** `apps/api/src/modules/finance/application/operational-postings.ts`, `apps/api/src/modules/finance/infrastructure/posting-source-repository.ts`, `apps/api/test/finance-ledger.test.ts` (corrected expectation)
* **Fix implemented:** The audit's second option: "post anyway and only restrict viewing". Once a business's ledger is initialized, operational events always post; people remain read-only (manual journals still 402 `FEATURE_READ_ONLY`). Businesses that never used Finance still get no ledger. No outbox or replay is needed, so nothing can be missed.
* **Regression tests:** `apps/api/test/finance-lapse.test.ts` — sales, a refund, a void and a damage write-off during the lapse; after reactivation revenue, returns, cash, inventory GL = stock value, and the close checklist's inventory item is "ok"; plus "a business that never used Finance gets no ledger". The existing test "read-only after Finance lapses … no new postings" asserted the defect itself; it now asserts the manual journal is still refused **and** the sale is recorded.
* **Test execution result:** Pass (original audit test passes).
* **Remaining limitations:** If the current period is closed during a lapse, sales are refused (as with Finance active) and reopening needs Finance access. Data from lapses before this fix (none in production) would need a one-off catch-up.

### F-05 — NSSF health-care and occupational-risk contributions ignore the wage ceiling

* **Original severity:** P1
* **Root cause:** `tax-provisioning.ts` seeded `NSSF-OR` and `NSSF-HC` without `wageFloor` / `wageCeiling`. Reproduced: HC 104,000 and OR 32,000 on 4,000,000.
* **Files changed:** `apps/api/src/modules/tax/infrastructure/tax-provisioning.ts`, `apps/api/src/modules/finance/infrastructure/finance-provisioning.ts`, `packages/database/migrations/0004_audit_integrity_rules.sql` (data migration for existing businesses)
* **Fix implemented:** All three schemes are seeded with the contributory wage band (see F-11 for the versions). Existing businesses still on the original seed are versioned by the migration; rows a business has edited are left alone.
* **Regression tests:** `apps/api/test/payroll-nssf.test.ts` — rows below the floor (400,000 → 12,000 / 15,600 / 4,800), inside the band (1,000,000), above the ceiling (4,000,000 → 30,000 / 39,000 / 12,000 = the audit's 81,000); plus a test that runs the 0004 data migration on a business reset to the legacy seed.
* **Test execution result:** Pass (original audit test passes).
* **Remaining limitations:** Legal values come from secondary sources (Prakas 234/26 as reported by Acclime/HRForte), as the audit noted. Confirm with a Cambodian adviser against the NSSF text.

### F-06 — Hyperdrive query caching would serve stale auth, permission and entitlement reads

* **Original severity:** P1
* **Root cause:** The deployment guide created Hyperdrive with default caching (60 s + 15 s stale, no invalidation on writes), and nothing checked it.
* **Files changed:** `docs/deployment-guide.md`, `apps/api/wrangler.jsonc` (comments), `apps/api/scripts/hyperdrive-config.ts` (new), `.github/workflows/ci.yml`
* **Fix implemented:** The guide creates the config with `--caching-disabled` (and explains `wrangler hyperdrive update <id> --caching-disabled`). A deploy gate reads the production Hyperdrive id(s) from `wrangler.jsonc`, fetches each config with `wrangler hyperdrive get`, and fails the deploy unless `caching.disabled` is `true` or if the id is still the placeholder. The CI deploy job runs it before `wrangler deploy`.
* **Regression tests:** `apps/api/test/deployment-config.test.ts` — JSONC parsing (comments, `//` inside URLs, trailing commas), the gate's decision on enabled / default / disabled / unreadable / placeholder configs, and that CI runs the gate before deploying and the guide uses `--caching-disabled`.
* **Test execution result:** Pass (unit level). **Not executed against Cloudflare.**
* **Remaining limitations:** Needs the staging check the audit specified (deactivate a member, next request 403 within 1 s) once a Cloudflare account and Hyperdrive config exist. The output format of `wrangler hyperdrive get` is assumed to contain the config JSON; if it differs, the gate fails closed (refuses to deploy).

## P2

### F-07 — Successive partial refunds lose a minor unit

* **Original severity:** P2
* **Root cause:** The final refund re-derived earlier refunds as `round(line × refundedQty / qty)` instead of using what was actually refunded. Reproduced: 3.33 × 3 = 9.99 of 10.00.
* **Files changed:** Same as F-01.
* **Fix implemented:** The last refund of a line takes `line − Σ actual earlier refund amounts` (and the same for VAT). Cost shares telescope on cumulative quantity (`round(C·q₁/Q) − round(C·q₀/Q)`), because non-restocked refund lines store a zero cost and cannot be summed.
* **Regression tests:** `sales-refunds-receivables.test.ts` "three single-unit refunds … (no lost minor unit)" asserts 3.33 / 3.33 / 3.34 and refunded total 10.0000; the property test asserts amount, VAT, net and cost of all refunds sum exactly to the line for 2,000 random lines.
* **Test execution result:** Pass (original audit test passes).
* **Remaining limitations:** On restock, the stock ledger values the return at unit cost × quantity (8 dp) while the GL uses the 4-dp cost share: a ≤ 0.0001 drift remains (audit §6 "minor", not a numbered finding).

### F-08 — A credit sale can be voided after customer payments

* **Original severity:** P2
* **Root cause:** `SaleService.void` only blocked sales with refunds; customer payments are separate documents whose journals a void does not reverse.
* **Files changed:** `apps/api/src/modules/sales/application/sale-service.ts`, `apps/api/src/modules/sales/infrastructure/sale-repository.ts` (`paidAtSale`), `apps/web/src/modules/sales/SaleDetailView.vue`
* **Fix implemented:** A void is refused (422, "Refund the items instead") when `amount_paid` exceeds what was tendered at the till, i.e. a customer payment exists. The Void button is hidden in that case. Same-day voids of unpaid or till-paid credit sales still work.
* **Regression tests:** `sales-refunds-receivables.test.ts` — void after a 40,000 payment → 422, sale still completed, AR reconciles at 60,000; unpaid and mixed-tender credit sales can still be voided and AR returns to 0.
* **Test execution result:** Pass (original audit test passes).
* **Remaining limitations:** None known.

### F-09 — Duplicate checkout retries return 409 and the POS reports a false failure

* **Original severity:** P2
* **Root cause:** Check-then-insert idempotency outside the transaction. Concurrent retries wait on the unique index and then raise 23505, mapped to 409; the POS treated every error as "not completed".
* **Files changed:** `apps/api/src/modules/sales/application/sale-service.ts`, `apps/web/src/app/api.ts` (`isDefinitiveRejection`), `apps/web/src/modules/sales/PosView.vue`
* **Fix implemented:** A unique violation on `sales_idempotency` is answered with the winning sale (200, `replayed`). The POS says "Sale not completed — no stock was deducted" only for definite rejections (4xx other than 408/409/425/429). Otherwise it says the status is unknown, tells the cashier to check Sales history, keeps the same idempotency key so pressing Complete again is safe, and refreshes the sales list.
* **Regression tests:** `apps/api/test/concurrency.pg.test.ts` (real PostgreSQL, executed, not skipped) — 6 concurrent requests with one key → statuses `[200×5, 201]`, one sale, one journal, stock 9, all responses the same sale id. `apps/web/src/app/api.test.ts` classifies statuses.
* **Test execution result:** Pass (original audit test passes).
* **Remaining limitations:** No request fingerprint: reusing a key with a different cart returns the original sale (optional item in the audit). Payment endpoints still have no idempotency keys (audit §6).

### F-10 — AR/AP aging use current balances and only operational documents

* **Original severity:** P2
* **Root cause (code inspection, confirmed):** Aging filtered documents by date but used today's `balance_due`, and ignored opening balances and manual journals with parties, so the totals did not match the control accounts.
* **Files changed:** `apps/api/src/modules/finance/infrastructure/financial-report-queries.ts`, `apps/web/src/modules/finance/FinancialReportsView.vue` (row key)
* **Fix implemented:** Aging is built from posted ledger lines on receivable/payable accounts up to `asOf`, per party. A party's balance is allocated to its newest charges (FIFO settlement) and aged from the due date (customer terms; purchase/expense due date; supplier terms). Lines without a party show as "Unassigned"/"No supplier", so the report total equals the control account on that date by construction. Response shape unchanged.
* **Regression tests:** `apps/api/test/aging.test.ts` — as of yesterday shows only a 44-day-old manual receivable (later sale and payment ignored) and equals account 1200 on that date; as of today 90,000 current; payables include a manual supplier bill (1–30 days) and an unassigned bill, total = account 2100. Existing aging/PDF/API-coverage tests pass.
* **Test execution result:** Pass.
* **Remaining limitations:** Payments are matched FIFO, not to the specific sale they were recorded against, so per-bucket figures can differ from per-sale balances (totals always agree). No separate "aging = control" close-checklist item was added because the two are now equal by construction.

### F-11 — NSSF pension history is not versioned

* **Original severity:** P2
* **Root cause:** One pension row with the new band, back-dated to 2022 when the books started earlier. While fixing it, a **second defect** was found: `payroll-run-service.ts` picked contribution versions with `new Map(rows)` on newest-first rows, which keeps the **oldest** version per code. It was latent only because each code had a single row.
* **Files changed:** `apps/api/src/modules/tax/infrastructure/tax-provisioning.ts`, `apps/api/src/modules/payroll/domain/salary-tax.ts` (`latestVersionPerCode`), `apps/api/src/modules/payroll/application/payroll-run-service.ts`, `packages/database/migrations/0004_audit_integrity_rules.sql`
* **Fix implemented:** Each scheme has two effective-dated versions: KHR 400,000–1,200,000 until 2026-10-31, KHR 600,000–1,500,000 from 2026-11-01. Payroll selects the latest version in force for the period end.
* **Regression tests:** `payroll-nssf.test.ts` — a June 2025 payroll uses the old band (pension 24,000 / HC 31,200 / OR 9,600 at 4,000,000; 400,000 floor); seeded versions have no overlap; data migration. `salary-tax.test.ts` — `latestVersionPerCode` keeps the newest version whatever the input order.
* **Test execution result:** Pass.
* **Remaining limitations:** The pension rate change scheduled for Oct 2027 is **not** seeded because the new rate is unconfirmed; the seeded note asks for a new version once confirmed. Bands before 2018 are not modelled.

### F-12 — Expense approval has no segregation of duties

* **Original severity:** P2
* **Root cause:** `approveInTx` never compared the approver with the creator.
* **Files changed:** `packages/database/src/schema/finance.ts`, `packages/database/migrations/0005_expense_self_approval_limit.sql`, `packages/contracts/src/schemas/finance.ts`, `apps/api/src/modules/finance/application/finance-settings-service.ts`, `apps/api/src/modules/expenses/application/expense-service.ts`, `apps/api/src/modules/expenses/infrastructure/expense-repository.ts`, `apps/web/src/modules/finance/FinanceSettingsPanel.vue`
* **Fix implemented:** New accounting policy `expenseSelfApprovalLimit` (default 0). Staff may approve an expense they created only up to that amount (base currency); "pay on the spot" counts as a self-approval. The owner may always self-approve, because nobody is above them and single-owner businesses would otherwise be stuck. Every self-approval is marked in the audit log.
* **Regression tests:** `apps/api/test/expense-approval.test.ts` — an accountant's own 100,000 expense → 403, pay-on-the-spot → 403, owner approves; with a 60,000 limit 60,000 passes and 60,001 is refused; owner self-approval allowed; exactly two flagged self-approvals in the audit log.
* **Test execution result:** Pass; existing expense, closing and attachment tests pass.
* **Remaining limitations:** Owner self-approval is allowed by design (decision #33). Recurring expenses generated by the scheduler count as created by the template's author.

### F-13 — Tax reporting is not sufficient for a VAT return

* **Original severity:** P2
* **Root cause:** The tax summary aggregated only journal lines carrying a tax code, so zero-rated, exempt and out-of-scope turnover (no VAT line) never appeared.
* **Files changed:** `apps/api/src/modules/finance/infrastructure/financial-report-queries.ts`, `apps/api/src/modules/finance/presentation/report-pdf.ts`, `apps/web/src/modules/finance/FinancialReportsView.vue`
* **Fix implemented:** `GET /finance/reports/tax-summary` (JSON and PDF) adds `bases` (per side and tax code: base and VAT), `salesBasesByTreatment` and `purchaseBasesByTreatment` (standard / zero-rated / exempt / out of scope), and `turnover`. Sales are net of refunds in the refund month; purchases net of returns; approved expenses included; foreign documents in base currency.
* **Regression tests:** `apps/api/test/vat-return-bases.test.ts` — standard, zero-rated and exempt sales with a refund and a VAT expense: bases 20,000 / 20,000 / 10,000, turnover 50,000, purchase base 100,000, and bases agree with output/input VAT in the ledger.
* **Test execution result:** Pass; PDF tests pass.
* **Remaining limitations — decision needed:** The **monthly prepayment of tax on income** is not calculated. The report now provides its base (`turnover`), but the rate and who is liable depend on the taxpayer regime and are not configured anywhere. Seeding a legal rate without a primary source was avoided. Decide whether to add it as configurable tax data. The summary is still a working paper, not a GDT return format.

## P3

### F-14 — Journal `partyId` is not validated

* **Original severity:** P3
* **Root cause:** `PostingService` and opening balances stored any UUID as party.
* **Files changed:** `apps/api/src/modules/finance/application/posting-service.ts` (`assertPartiesExist`), `apps/api/src/modules/finance/infrastructure/ledger-repository.ts`, `apps/api/src/modules/finance/application/opening-balance-service.ts`, `packages/database/migrations/0004_audit_integrity_rules.sql` (journal line trigger)
* **Fix implemented:** Every posting and opening-balance save checks that each party exists in the same organization **and** matches its party type (404 otherwise). The `journal_lines` trigger enforces the same rule.
* **Regression tests:** `apps/api/test/tenant-body-references.test.ts` (promoted from `security.audit.test.ts`) — foreign customer, foreign supplier, wrong type, unknown id, foreign party in opening balances → 404; own customer → 201; a direct SQL insert with a foreign party is rejected by the trigger. The promoted tests for other foreign ids and for the Free-tenant OpenAPI sweep still pass.
* **Test execution result:** Pass.
* **Remaining limitations:** None known.

### F-15 — `requires(A, B)` mixes entitlement and permission across features

* **Original severity:** P3
* **Root cause:** The middleware checked "any listed feature entitled" and "any listed permission held" independently.
* **Files changed:** `apps/api/src/middleware/tenant.ts`
* **Fix implemented:** A permission counts only if its own feature is entitled at the required level. If the member's only matching permission belongs to a locked feature, the response is 402 for that feature; otherwise 403 as before.
* **Regression tests:** `apps/api/src/middleware/tenant.test.ts` — holding `payroll.view` with Finance reports entitled but payroll not → 402 (previously 200); unchanged behaviour for missing permission, nothing entitled, read-only reads/writes and owner.
* **Test execution result:** Pass; the full Free-tenant sweep (every Finance/Payroll/Attachments operation → 402/403) still passes.
* **Remaining limitations:** None known.

### F-16 — Module coupling and dependency cycles

* **Original severity:** P3
* **Root cause:** `finance/presentation/routes.ts` mounted seven other modules' routes and `finance-provisioning.ts` imported payroll and tax provisioning, making Finance and its dependants one cycle. `integrations.ts` and `scheduled.ts` ran raw SQL outside the layering test.
* **Files changed:** `apps/api/src/modules/routes.ts`, `apps/api/src/modules/finance/presentation/routes.ts`, `apps/api/src/modules/finance/infrastructure/finance-provisioning.ts` (`registerFinanceProvisioner`), `apps/api/src/modules/integrations.ts`, `apps/api/src/modules/cash/infrastructure/cash-session-repository.ts`, `apps/api/src/modules/scheduled.ts`, `apps/api/src/modules/expenses/infrastructure/recurring-schedule-queries.ts` (new), `apps/api/test/architecture.test.ts`
* **Fix implemented:** The composition root mounts every module's routes and applies `financeReady()`. Tax and payroll seeds are registered as Finance provisioners in `integrations.ts`; Finance refuses to initialize a partial foundation if they are missing. Raw queries moved into infrastructure. Measured with an import-graph scan: the Finance cycle (finance, cash, expenses, payroll, purchasing, receivables) is gone.
* **Regression tests:** `test/architecture.test.ts` — the composition root contains no direct database access; Tarjan cycle detection over module imports fails on any cycle except the one documented below, and asserts Finance depends on nothing that depends on it.
* **Test execution result:** Pass; all API, OpenAPI coverage and E2E tests pass with the new routing.
* **Remaining limitations — decision needed:** One cycle remains among **identity, tenancy, access-control and subscriptions** (registration orchestration: identity routes → tenancy → subscriptions/role provisioning → …). Breaking it means moving registration into a composition-level use case or domain events. It touches authentication flows, so it was not done at P3 without review. The architecture test pins it so it cannot grow. `tenancy/application → access-control/infrastructure` is part of it.

### F-17 — Base currency and timezone guards are incomplete

* **Original severity:** P3
* **Root cause:** Onboarding only checked `sales`; profile updates could change the timezone at any time.
* **Files changed:** `apps/api/src/modules/tenancy/infrastructure/organization-repository.ts` (`hasTransactions`), `apps/api/src/modules/tenancy/application/organization-service.ts`
* **Fix implemented:** Base currency and timezone cannot change (at onboarding or via `PATCH /organization`) once any sale, stock movement, journal entry, purchase or expense exists. Unchanged values are accepted.
* **Regression tests:** `apps/api/test/tenancy-guards.test.ts` — after receiving stock only, onboarding with USD or another timezone → 422; a fresh business may choose both; after a sale the timezone cannot be edited but other fields can.
* **Test execution result:** Pass.
* **Remaining limitations:** None known.

### F-18 — Operational readiness gaps

* **Original severity:** P3 (P1 before go-live)
* **Root cause:** No production environment exists; the configuration contains placeholders.
* **Files changed:** `.github/workflows/ci.yml`, plus the F-06 gate.
* **Fix implemented:** The deploy job now refuses to migrate or deploy while `wrangler.jsonc` still has `app.example.com` or its `APP_URL` differs from the repository variable. The F-06 gate refuses the placeholder Hyperdrive id.
* **Regression tests:** `deployment-config.test.ts` — the guard runs before the production migration; the repository still carries the placeholder, so a deploy today is correctly refused.
* **Test execution result:** Pass (CI wiring only).
* **Remaining limitations — blocker:** Error monitoring/alerting (choose a provider), and running rate limiting, cron, backups and the restore drill against Cloudflare/Neon all need the owner's accounts. Production remains **not ready**.

---

## Additional defects found while fixing

| # | Defect | Fix | Test |
|---|---|---|---|
| A | Payroll picked the **oldest** contribution version per code (`new Map` on newest-first rows) | `latestVersionPerCode` | `salary-tax.test.ts`, `payroll-nssf.test.ts` |
| B | The same sale line listed twice in one refund passed the remaining-quantity check twice (over-refund) | Duplicate lines rejected (422) | `sales-refunds-receivables.test.ts` "rejects the same sale line twice" |
| C | Raw SQL in `modules/integrations.ts` and `modules/scheduled.ts` escaped the layering test | Moved to infrastructure; test extended | `architecture.test.ts` |
| D | Aging table row key could be `"undefined"` for unassigned rows (web) | Key falls back to the party name | Typecheck / manual review |

## Workflow re-verification

* **E2E (Playwright, real UI → Vite → Worker → PostgreSQL), 4 / 4 pass:** free package journey; Finance & payroll (trial, purchase, expense, statements, payroll); operations (refund, void, receipt upload, period close → POS sale refused "is closed" → audited reopen, password reset); Finance extras. The period-closed message for dates inside the closed period is unchanged; dates before it get a specific message.
* **Database:** migrations 0003–0005 applied to the local dev database and to real PostgreSQL 17 in the concurrency suite; all migrations apply on PGlite in every test file.
* **OpenAPI:** response schemas regenerated (`pnpm --filter @bms/api openapi:responses`); they include `receivableCredit`, `expenseSelfApprovalLimit` and the new tax-summary fields.

## Audit artifacts

The auditor's reproductions in `apps/api/audit/` were kept unchanged in behaviour (two unused identifiers were removed so `pnpm lint` passes) as independent evidence; all 12 now pass. Each was promoted, with extra cases, into `apps/api/test/`:

| Audit file | Promoted to |
|---|---|
| `sales-refunds.audit.test.ts`, `receivables.audit.test.ts` | `test/sales-refunds-receivables.test.ts` |
| `periods.audit.test.ts` | `test/period-lock.test.ts` |
| `entitlement-lapse.audit.test.ts` | `test/finance-lapse.test.ts` |
| `payroll.audit.test.ts` | `test/payroll-nssf.test.ts` |
| `idempotency.pg.audit.test.ts` | `test/concurrency.pg.test.ts` (same database reset, so not a second `.pg` file) |
| `security.audit.test.ts` | `test/tenant-body-references.test.ts` |

## Decisions needed from the owner

1. **F-13:** Should the system calculate the monthly prepayment of tax on income? If so, confirm the rate(s) and which taxpayer classes owe it.
2. **F-16:** Approve a follow-up refactor of registration orchestration to break the platform-core cycle.
3. **F-05 / F-11:** Have a Cambodian adviser confirm the NSSF bands and supply the Oct 2027 pension rate.
4. **F-06 / F-18:** Provide the Cloudflare/Neon accounts so Hyperdrive caching, rate limiting, cron, backups and the restore drill can be verified on staging, and choose an error-monitoring provider.

---

## Phase 8 — owner decisions implemented (2026-11-30)

Baseline: commit `c938224`, tag `phase-7-baseline` (all suites green, re-verified before any change). Work on branch `phase-8`. Full report: [`../reports/phase-8-implementation-report.md`](../reports/phase-8-implementation-report.md); test evidence: [`../reports/regression-test-report.md`](../reports/regression-test-report.md).

### F-13 — Monthly prepayment of tax on income (decision 1)

* **Status:** Resolved in code; **pending Cambodian tax-adviser verification** (no compliance claim).
* **Files:** `packages/database/src/schema/tax.ts`, `migrations/0006_income_tax_prepayment_and_nssf_versions.sql`, `apps/api/src/modules/tax/domain/income-tax.ts` (+ test), `tax/infrastructure/income-tax-repository.ts`, `tax/application/income-tax-service.ts`, `tax/presentation/routes.ts`, `tax/infrastructure/tax-provisioning.ts`, `finance/domain/chart-of-accounts.ts`, `packages/contracts/src/schemas/finance.ts`.
* **Implemented:** effective-dated rules (prepayment 1%, basis turnover incl. taxes except VAT, due the 20th; annual minimum tax as a separate kind), opt-in per business with a start month, taxpayer class and regime applicability, QIP flag, QIP holidays and statutory exemptions by date (exempt days excluded from the base), calculate → record (Dr 1440 / Cr 2251) → pay (Dr 2251 / Cr cash), annual settlement (max(tax on income, minimum tax), FIFO credits, expiry if a limit is configured, carry-forward lots, Dr 7900 / Cr 1440 / Cr 2250) and a credit/ledger reconciliation. No rate appears in business logic.
* **Tests:** `src/modules/tax/domain/income-tax.test.ts` (19) and `test/income-tax-prepayment.test.ts` (16): normal business, VAT-inclusive sales, discounts and refunds, non-VAT taxes, rule versions, tax-exempt QIP, holiday ending and starting mid-month, exemption over recorded month refused, monthly calculation/record/pay journals, annual reconciliation over two years, unused and expired credits, minimum tax binding and exempt, not auto-enabled, tenant/permission checks.

### F-16 — Registration/subscription import cycle (decision 2)

* **Status:** Resolved.
* **Files:** `modules/onboarding/application/{ports,business-onboarding}.ts` (new), `identity/application/ports.ts` (new), `identity/presentation/routes.ts` (`createIdentityRoutes`), `tenancy/application/organization-provisioning.ts` (new), `tenancy/application/organization-service.ts`, `subscriptions/application/{ports,subscription-service}.ts`, `access-control/application/member-service.ts`, `modules/integrations.ts`, `app.ts`, `test/architecture.test.ts`.
* **Fix:** onboarding orchestrator owns the single transaction and talks to tenancy, access control and subscriptions only through ports bound in the composition root; identity depends on its own port; subscriptions reaches access control through an entitlement-change port. No lazy imports, no global service locator beyond the existing composition-root registration pattern.
* **Tests:** `test/onboarding.test.ts` (7: order and atomicity with fake ports, rollback on failure, owner-role guard, API contract unchanged, rollback with no default plan leaves no rows, second business isolated, wiring complete). `test/architecture.test.ts` (8): no module cycles, no runtime file cycles, no dynamic imports, platform-core boundaries — shown to fail on the Phase 7 source and on a planted cycle. All registration, onboarding, role and subscription tests pass.

### F-05 / F-11 — NSSF configuration (decision 3)

* **Status:** Resolved in code; **pending adviser verification** of thresholds, calculation method and wage table.
* **Files:** `tax-provisioning.ts` (`nssfSchemes`, `NSSF_SOURCES`, `NSSF_PENSION_PHASE_2`), schema/migration 0006 (`calculation_method`, `verification_status`, `source_references`, `verified_by/at`, `verification_note`, `created_by`), `tax/application/tax-service.ts` (`addContributionVersion`, `setContributionVerification`), `tax/presentation/routes.ts`.
* **Implemented:** pension 2% + 2% to Sep 2027 and 4% + 4% from Oct 2027; band 600,000–1,500,000 from Nov 2026 with Prakas 234/26 and Notification 3135/26 cited; history untouched (data migration only closes the open version's end date). Forward-only admin versions and audited verification.
* **Tests:** `test/payroll-nssf.test.ts` (9): seeded versions/sources/no overlap, Sep vs Oct 2027 employer and employee pension, historical payroll unchanged after a new version, admin version + audit, verification + audit + permission, 0006 data migration on a Phase 7-seeded business (idempotent).
* **Open:** Prakas 449 defined OR/HC on an assumed-wage table; whether 234/26 keeps one is unverified → production blocker.

### F-06 — Hyperdrive (decision 4)

* **Status:** Mitigated; **not executed against Cloudflare** (no account in this environment).
* **Files:** `apps/api/scripts/verify-deployment.ts` (new), `scripts/staging-verification.ts` (new), `wrangler.jsonc` (staging env), `.github/workflows/{ci,staging}.yml`, `test/deployment-config.test.ts`.
* **Implemented:** pre-migration Cloudflare check and post-migration full gate: live Hyperdrive config must have caching disabled and point at the migrated database; bindings, secrets, staging/production isolation, connectivity, migrations. Post-deploy: a deactivated member must be refused on the next request; stock/sales visible to the next read. One cache-disabled connection only.
* **Tests:** `deployment-config.test.ts` (12). The gate was run against the local database (detected the two pending migrations, then passed after migrating) and fails closed on the placeholder configuration.

### F-18 — Monitoring and staging (decisions 5 and 7)

* **Status:** Implemented; **staging deployment not executed** — requires Cloudflare, Neon and Sentry credentials. See [`../reports/staging-deployment-report.md`](../reports/staging-deployment-report.md).
* **Files:** `packages/shared/src/monitoring.ts` (+ test), `apps/api/src/shared/monitoring.ts`, `src/index.ts` (`withSentry`), `src/shared/errors.ts`, `src/app.ts` (`/health`), `src/modules/scheduled.ts`, platform test-error endpoint, `apps/web/src/app/monitoring.ts` (+ test), `main.ts`, `session.ts`, `vite.config.ts` (hidden source maps + upload), `wrangler.jsonc` (Issues, query-string redaction, version metadata).
* **Tests:** `packages/shared/src/monitoring.test.ts` (5), `apps/api/test/monitoring.test.ts` (6), `apps/web/src/app/monitoring.test.ts` (4). The staging verification script was rehearsed against the local Workers runtime: 11/12 PASS, Sentry check NOT RUN (no credentials) — this is **not** a staging result.

### Decision 6 — approval workflows and aging

* **Files:** schema/migration `0007_approval_policies.sql`, `expenses/application/expense-service.ts`, `expenses/infrastructure/expense-repository.ts`, finance settings contract/service, `finance/infrastructure/financial-report-queries.ts`, `finance/presentation/closing-routes.ts`.
* **Implemented:** `selfApprovalPolicy` (sole-owner self-approval kept), `expenseSecondApprovalThreshold` (two different approvers; waived and recorded for a sole approver), `expenses.self_approved` + `first_approved_by/at` (backfilled), aging `allocation=fifo|explicit`.
* **Tests:** `test/expense-approval.test.ts` (+3), `test/aging.test.ts` (+2: explicit vs FIFO for AR and AP, as-of date, totals = control accounts).

### Additional defects found during Phase 8

| # | Defect | Fix |
|---|---|---|
| E | Adding Sentry brought `@opentelemetry/api`, an optional peer of drizzle-orm, so pnpm created a second drizzle-orm instance and types diverged (`count()` typed as `{}`) | `@opentelemetry/api` added to `@bms/database` so every package resolves one drizzle-orm |
| F | `OrganizationService` was the only place that knew how to build a business; registration and "add a business" shared it through a cross-module import | Replaced by the onboarding orchestrator (F-16) |

