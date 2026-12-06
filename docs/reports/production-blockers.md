# Remaining Production Blockers (as of 2026-11-30)

**The system is not production-ready.** Production may be considered only after every blocker below is closed with evidence. Nothing here has been deployed to production.

| # | Blocker | Owner | Needed | Evidence that closes it |
|---|---|---|---|---|
| B1 | **Staging verification not executed** | Owner (accounts) + engineering | Cloudflare account/token, Neon staging branch, staging Hyperdrive (`--caching-disabled`), R2 bucket, domain, Sentry projects, GitHub `staging` environment | `Staging` workflow green; all 12 checks PASS, including Sentry redaction (`docs/reports/staging-deployment-report.md` updated) |
| B2 | Production environment configuration | Owner | Real `APP_URL`, production Hyperdrive id, secrets (`BETTER_AUTH_SECRET`, `SENTRY_DSN`), GitHub `production` environment with required reviewers | `verify-deployment.ts --env production` passes |
| B3 | Hyperdrive behaviour on Cloudflare (F-06) | Engineering | B1 | Check 11 PASS on staging (deactivated member refused on next request); gate reads `caching.disabled: true` |
| B4 | Monitoring verified (F-18) | Engineering | B1 | Check 12 PASS; Workers Issues visible in the Cloudflare dashboard for the staging Worker; alert rules defined in Sentry |
| B5 | **Cambodian tax review — PToI and minimum tax** (F-13) | Tax adviser | Review `docs/cambodia-tax-configuration.md` → *Prepayment of tax on income*: classes/regimes liable, base (other income? manual revenue?), rounding, deadline adjustments, credit carry-forward limit, creditability against minimum tax, minimum-tax rate/article/applicability, effective date. **Also currency (added 2026-12-06):** whether books may be kept in USD and with what approval, the official rate for tax, VAT in KHR on USD-priced invoices, riel rounding of change — see `docs/plans/dual-currency-operation.md` → *Decisions needed* 1–4 | Rules marked `verified` (or corrected via a new version) and a signed review note. Note: NSSF versions have a review action, but income-tax rules do not yet — recording their verification needs a small API + migration (verified by/at/note) |
| B6 | **Cambodian payroll review — NSSF** (F-05/F-11) | Payroll adviser | Khmer texts and annexes of Prakas 234/26, Notification 3135/26, Sub-Decree 32 (phase 2) and Prakas 449; in particular whether contributions use the actual capped wage or an assumed-wage table | Each version marked `verified` via `POST /finance/tax/contributions/:id/verification`; wage-table support built if required |
| B7 | Financial integrity checks on staging data | Engineering + accountant | B1 | Trial balance balanced; AR/AP aging = control accounts; inventory GL = stock valuation; PToI credit reconciled; restore drill integrity checks pass on staging |
| B8 | Security checks on staging | Engineering | B1 | Rate limiting observed on Cloudflare; cookies Secure/HttpOnly on the real domain; origin check; tenant-isolation suite against staging; dependency audit |
| B9 | Database backup and recovery verification | Owner + engineering | R2 backup bucket + credentials; Neon PITR retention | Nightly `backup.yml` run green; quarterly `restore-drill.sh` executed against a scratch Neon branch with integrity checks passing; RPO/RTO recorded |
| ~~B10~~ | ~~UI for Phase 8 settings~~ — **closed 2026-11-30** | Engineering | — | Built: *Tax → Tax on income* (profile, monthly prepayments calculate/record/pay, rules versions, exemptions, annual settlement, credit reconciliation), *Tax → Salary tax & NSSF* (versions, sources, adviser review), *Chart of accounts → Accounting policies* (self-approval policy, second-approval threshold), expense drawer (1-of-2 state, self-approved flag), aging *Payment allocation* toggle. E2E `e2e/phase8-settings.spec.ts` passes. |

## Known limitations accepted for launch (not blockers unless the adviser says otherwise)

* Better Auth account creation happens before the business transaction; if business creation fails, the user retries with `POST /organizations` (unchanged behaviour).
* Annual tax on income is entered from the adviser's return; taxable profit is not computed. No GDT filing formats.
* PToI due dates are not shifted for weekends/public holidays.
* Aging FIFO remains the default allocation policy; explicit allocation is opt-in per report request.
