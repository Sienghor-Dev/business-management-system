# Regression Test Report — Phase 8

Run on 2026-11-30, branch `phase-8`, local machine (macOS, Node 22, PostgreSQL 17 on :54329). Compared with the verified Phase 7 baseline (tag `phase-7-baseline`).

| Suite | Command | Phase 7 baseline | Phase 8 | Result |
|---|---|---|---|---|
| Lint | `pnpm lint` | 0 errors, 2 warnings | 0 errors, 2 warnings (same pre-existing `console.log` in build scripts) | ✅ |
| Typecheck | `pnpm typecheck` | 7 / 7 packages | 7 / 7 packages | ✅ |
| API (unit, PGlite integration, API, architecture, OpenAPI, coverage) | `pnpm --filter @bms/api test` | 183 tests / 36 files | **252 tests / 40 files** | ✅ all pass |
| Real PostgreSQL concurrency | included above (`TEST_DATABASE_URL` set — executed, not skipped) | 3 | 3 | ✅ |
| Packages + web (shared, contracts, database, design tokens, UI, web) | `pnpm test` | 32 | **41** | ✅ all pass |
| Audit reproductions | `vitest run -c audit/vitest.audit.config.ts` | 12 / 12 | 12 / 12 | ✅ |
| Production build | `pnpm build` (Vite + `wrangler deploy --dry-run`) | OK, 1.23 MB gzip | OK, 1.35 MB gzip (Sentry SDK) | ✅ |
| Staging bundle | `wrangler deploy --dry-run --env staging` | n/a | OK, isolated bindings | ✅ |
| E2E (Playwright, real UI → Vite → Workers runtime → PostgreSQL) | `pnpm exec playwright test` | 4 / 4 | 4 / 4 | ✅ |
| Migrations on local dev DB | `pnpm db:migrate` | 0000–0005 | 0000–0007 applied; deploy gate confirms none pending | ✅ |

## New and changed tests

| File | Tests | Covers |
|---|---:|---|
| `apps/api/src/modules/tax/domain/income-tax.test.ts` (new) | 19 | configured rates, non-VAT taxes, rounding, negative months, rule versions, applicability, due dates, holiday splits, settlement FIFO/expiry/minimum tax |
| `apps/api/test/income-tax-prepayment.test.ts` (new) | 16 | F-13 through the API, journals and balances (list in fix tracking) |
| `apps/api/test/onboarding.test.ts` (new) | 7 | F-16 orchestrator order/atomicity, rollback, contracts, isolation |
| `apps/api/test/architecture.test.ts` (changed) | 8 (was 5) | no module cycles, no runtime file cycles, no dynamic imports, core boundaries |
| `apps/api/test/payroll-nssf.test.ts` (changed) | 9 (was 4) | NSSF versions/sources, Oct 2027 switch, admin versions, verification, migration 0006 |
| `apps/api/test/expense-approval.test.ts` (changed) | 4 (was 1) | sole-owner self-approval, `sole_approver_only`, second approval |
| `apps/api/test/aging.test.ts` (changed) | 4 (was 2) | explicit vs FIFO allocation, as-of date, control-account equality |
| `apps/api/test/monitoring.test.ts` (new) | 6 | Sentry options, redaction, 5xx captured / 4xx not, request id, health |
| `apps/api/test/deployment-config.test.ts` (changed) | 12 (was 4) | deploy gate decisions, isolation, secrets, Hyperdrive origin, migrations, workflow order |
| `packages/shared/src/monitoring.test.ts` (new) | 5 | redaction rules |
| `apps/web/src/app/monitoring.test.ts` (new) | 4 | Vue init, route patterns, scrubbing |

## Negative controls (tests proven to detect the defect)

* New architecture tests run against the Phase 7 source: **2 failures** (module cycle, core internals) — they pass on Phase 8.
* A planted two-file value-import cycle with a dynamic `import()`: **2 failures** (runtime cycle, lazy import).
* Deploy gate against the unmigrated local DB: reported `0006`, `0007` pending; after migrating: pass.
* Staging verifier with a wrong `Origin`: every check FAILED (it reports failure, never pass).

## Not covered here

Anything that needs Cloudflare, Neon or Sentry (see [`staging-deployment-report.md`](staging-deployment-report.md)), and the UI for the new tax/approval settings (API only).

## Addendum — Phase 8 UI screens (2026-11-30)

| Suite | Result |
|---|---|
| Lint | 0 errors, same 2 pre-existing warnings |
| Typecheck | 7 / 7 |
| API + packages + web (`pnpm test`) | 252 + 41, all pass (no API changes) |
| Build | OK (Worker 1.35 MB gzip, unchanged) |
| E2E | **5 / 5** — new `e2e/phase8-settings.spec.ts` (approval policies, sole-owner approval with waived second approval and self-approved flag, tax on income enable/calculate/record/reconcile, exemption, rule version, NSSF review, aging allocation toggle); `operations.spec.ts` now expects the "Expense approved" toast |
