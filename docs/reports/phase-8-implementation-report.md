# Phase 8 Implementation Report — Final Audit Resolution & Staging Readiness

| | |
|---|---|
| Date | 2026-11-30 |
| Baseline | Commit `c938224`, tag `phase-7-baseline` on `main` — re-verified green before any change (lint 0 errors, typecheck 7/7, API 183/183, audit 12/12, packages 32/32, build OK) |
| Branch | `phase-8` |
| Result | All approved decisions implemented in code with tests. **Staging was not executed** (no Cloudflare, Neon or Sentry credentials in this environment). **Not production-ready** — see [`production-blockers.md`](production-blockers.md). |

## Summary by decision

| # | Decision | Outcome | Evidence |
|---|---|---|---|
| 1 | F-13 monthly prepayment of tax on income | ✅ Implemented as opt-in, effective-dated configuration with exemptions, accounting and annual settlement · 🟡 pending tax-adviser verification | 35 new tests |
| 2 | F-16 registration/subscription import cycle | ✅ Resolved: onboarding orchestrator + ports; zero module cycles, zero runtime file cycles | 7 onboarding + 8 architecture tests |
| 3 | F-05/F-11 NSSF configuration | ✅ Thresholds sourced, pension phase 2 (Oct 2027) seeded, verification status and change history · 🟡 pending adviser verification (calculation method/wage table open) | 9 NSSF tests |
| 4 | F-06 Hyperdrive | ✅ Deploy gate reads the live config (caching, origin, bindings, secrets, isolation, migrations) · ⏸ not run against Cloudflare | 12 deployment tests; gate run on local DB |
| 5 | F-18 Sentry monitoring | ✅ Worker + Vue + Workers Issues, redaction, release/environment, source maps · ⏸ not verified against Sentry | 15 monitoring tests |
| 6 | Approval workflows and aging | ✅ Configurable self-approval, second-approval threshold, explicit aging allocation (FIFO default) | 5 new tests |
| 7 | Staging deployment and verification | ✅ Separate staging env, workflow and 12-check verifier · ⏸ **not executed** — rehearsed on local runtime only | local rehearsal 11/12, Sentry NOT RUN |
| 8 | Deliverables | ✅ Docs updated; four reports created | this folder |

## 1. Prepayment of tax on income (F-13)

**Model.** `income_tax_rules` (kinds `prepayment` and `minimum_tax`; rate, basis, due day, applicable classes and regimes, credit carry-forward years, creditable against minimum tax, effective dates, legal reference, structured sources, verification status), `income_tax_exemptions` (QIP tax holiday / statutory exemption, inclusive dates, what each exempts), `income_tax_prepayments` (one per business and month, with its base components, rule and rate used, due date, status and journal links), `income_tax_settlements` (per tax year, with credit lots after settlement). The tax profile gained `incomeTaxRegime`, `prepaymentEnabled` / `prepaymentEnabledFrom`, `qualifiedInvestmentProject` / `qipReference`, `subjectToMinimumTax`.

**Never automatic.** Seeding a rule does not enable it; a `tax.manage` user enables prepayment from a month. The calculation refuses months before that, businesses whose class or regime the rule does not cover, and months without a rule.

**Calculation.** Base = net sales after discounts (ex-VAT) − refunds + non-VAT taxes on those lines + manual revenue journals, on days not covered by an exemption. Amount = base × configured rate, rounded to the currency's minor unit; never negative. Due date = configured day of the next month.

**Accounting** (new account 2251 and mappings for 1440, 2250, 7900): record Dr prepaid tax on income / Cr PToI payable; pay Dr PToI payable / Cr cash; settlement Dr tax expense / Cr prepaid (credits applied, expired credit) / Cr tax on profit payable. The prepaid account is reconciled against the carried-forward lots on every overview.

**Minimum tax** is a separate annual liability: tax due = max(tax on income, minimum tax when subject and not exempt for the whole year).

**Not done / assumptions:** the annual tax on income is entered from the adviser-prepared return (taxable profit is not computed); no GDT return format; deadline not shifted for weekends/holidays; minimum-tax row seeded dormant (it was not part of the approved configuration); UI screens added afterwards (see *UI screens* below). Full list in `docs/cambodia-tax-configuration.md`.

## 2. Registration/onboarding without cycles (F-16)

`BusinessOnboarding` (new `onboarding` module) owns one transaction: business + default location (tenancy) → default roles, returning the owner role (access control) → owner membership (tenancy) → default units → free plan (subscriptions) → audit. Each step is a port implemented by the owning module and bound in `modules/integrations.ts`; `app.ts` injects it into `createIdentityRoutes`. Subscriptions calls access control's role-template installation through a fail-closed `EntitlementChangeHandler` port. Access control takes the auth type from `config/env` instead of identity internals; identity reads the organization context through tenancy's application layer.

Preserved: API contracts (`POST /registration`, `POST /organizations`, `GET /me/context` unchanged — OpenAPI and E2E pass), default ownership and owner role, free plan, tenant isolation, atomicity and rollback (a missing default plan leaves no business rows), and the recovery path. Unchanged limitation: the Better Auth account is created before the business transaction.

The architecture test now forbids any module cycle (the Phase 7 `KNOWN_CYCLE` exception is deleted), any runtime value-import cycle between files anywhere in `src/`, any dynamic `import()`, and any platform-core import of another module's infrastructure; onboarding may import no module. Verified to fail on the Phase 7 source and on a planted file cycle with a lazy import.

## 3. NSSF (F-05 / F-11)

Seven effective-dated versions per business: pension 2022-10→2026-10 (old band), 2026-11→2027-09 (new band, 2% + 2%), from 2027-10 (4% + 4%); OR and HC old/new band. Every version carries legal reference, sources (Prakas 234/26, Notification 3135/26, Sub-Decree 32, Prakas 449), `calculationMethod = capped_actual_wage`, `verificationStatus = pending_adviser_verification`. New API: add a version forward-only (closes the previous one), record verification (who/when/note). Both audited with before/after values. Migration 0006 brings existing businesses to the same state without touching historical rows (applied to the local dev DB: 32 businesses).

Research note: public sources show NSSF Prakas 449 computed OR/HC on an assumed-wage table; whether that table survives Prakas 234/26 could not be confirmed and is a blocker for adviser review. A payroll-guide source still cites the 1,200,000 ceiling, which predates the November 2026 change.

## 4. Hyperdrive and deployment gate (F-06)

`scripts/verify-deployment.ts --env staging|production` checks, failing closed: environment vars and real `APP_URL`; all bindings; observability + Workers Issues + query-string redaction; cron; nodejs_compat; staging/production share no Hyperdrive config, bucket or rate-limit namespace; Worker secrets `BETTER_AUTH_SECRET` and `SENTRY_DSN`; live Hyperdrive config has caching disabled and its origin equals the migrated database; database connectivity; every migration applied. Runs once before migrating (`--skip-db`) and once after. Local run: correctly reported placeholders, missing Cloudflare auth and the two pending migrations, and passed the database check after migrating.

## 5. Monitoring (F-18)

Sentry on the Worker (`withSentry`; unhandled exceptions, 5xx responses, cron failures; request-id, route, method, organization tags; release = git SHA, environment = `ENVIRONMENT`) and on Vue (router tracing with route patterns, same-origin trace propagation, opaque user/business ids, hidden source maps uploaded and deleted in CI). One shared scrubber for both. Workers real-time Issues enabled. No credentials → disabled; staging/production refuse to deploy without them; `/health` reports the monitoring status. A super-admin endpoint raises a controlled exception for verification.

## 6. Approval workflows and aging

`selfApprovalPolicy` (`allowed` default keeps today's behaviour, including sole-owner self-approval; `sole_approver_only` refuses self-approval while another approver exists), `expenseSecondApprovalThreshold` (two different approvers; waived and recorded for a sole approver; no pay-on-the-spot; reset on edit/reject). Self-approvals are flagged on the expense record (`self_approved`, backfilled) and in the audit log. Aging: `allocation=explicit` alongside the FIFO default, both as of the requested date and equal to the control accounts.

## 7. Staging

Implemented: `env.staging` in `wrangler.jsonc`, `.github/workflows/staging.yml` (manual, protected environment), the gate, and `scripts/staging-verification.ts` (12 checks). Not executed — see [`staging-deployment-report.md`](staging-deployment-report.md).

## Migrations

| Migration | Contents | Applied to local dev DB |
|---|---|---|
| `0006_income_tax_prepayment_and_nssf_versions` | 4 income-tax tables; profile columns; NSSF verification columns; data: pension phase 2, NSSF sources, account 2251 + mappings, income-tax rules for existing businesses | ✅ |
| `0007_approval_policies` | finance settings policy columns (+ CHECKs); expense first-approval and self-approved columns; backfill of past self-approvals | ✅ |

Both are additive. They run on PGlite in every test file and on PostgreSQL 17 in the concurrency suite.

## Dependency changes

`@sentry/cloudflare` (api), `@sentry/vue` and dev `@sentry/vite-plugin` (web), `@opentelemetry/api` (database — keeps a single drizzle-orm instance). Worker bundle 1.35 MB gzip (was 1.23 MB).

## UI screens (added 2026-11-30, closes blocker B10)

| Screen | Where | What it does |
|---|---|---|
| Tax on income | *Finance → Tax → Tax on income* (`IncomeTaxPanel.vue`) | Regime, prepayment on/off with first month, QIP and reference, subject to minimum tax; monthly prepayments (calculate/recalculate, record, pay from a base-currency account, overdue flag); rule versions for prepayment and minimum tax (rate, due day, classes, regimes, carry-forward, sources); exemptions/tax holidays; annual settlement; prepaid-credit reconciliation with the ledger; adviser-verification disclaimer |
| NSSF versions | *Finance → Tax → Salary tax & NSSF* (`ContributionsPanel.vue`) | Version history per scheme with period, rates, floor/ceiling, method, legal reference and linked sources; "in force" marker; add a version going forward; record an adviser review (status + note, audited) |
| Approval policies | *Chart of accounts → Accounting policies* (`FinanceSettingsPanel.vue`) | Self-approval policy, staff self-approval limit, second-approval threshold (on/off + amount) |
| Expense approval state | *Expenses* drawer | "approved 1 of 2" badge and note; the first approver cannot give the second approval; "self-approved" flag |
| Aging allocation | *Financial reports → Receivables/Payables aging* | Oldest first (FIFO) / As allocated; also applied to CSV and PDF |

Shared `SourceReferencesEditor.vue` edits the sources of rule and NSSF versions. Verified by `e2e/phase8-settings.spec.ts` (real UI → Vite → Workers runtime → PostgreSQL). Not covered: marking income-tax rules as verified (no API yet; see blocker B5).
