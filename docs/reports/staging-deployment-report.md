# Staging Deployment Report — Phase 8

| | |
|---|---|
| Date | 2026-11-30 |
| Staging status | **NOT DEPLOYED — NOT VERIFIED** |
| Reason | No Cloudflare account/API token, Neon project or Sentry project is available in this environment (`wrangler secret list` fails unauthenticated; the Hyperdrive id and `APP_URL` in `wrangler.jsonc` are placeholders). Per the instruction, staging is not reported as successful because it did not run against Cloudflare and Neon. |

## What is ready

| Item | State |
|---|---|
| Separate Worker environment | `env.staging` in `apps/api/wrangler.jsonc` — own Hyperdrive binding (placeholder id), R2 `bms-files-staging`, rate-limit namespaces 2001/2002, version metadata, cron, observability + Workers Issues + query-string redaction. `wrangler deploy --dry-run --env staging` builds. |
| Separate Neon database/branch | Documented setup; the gate refuses a staging Hyperdrive whose origin differs from `STAGING_DATABASE_URL` or that is shared with production. |
| Isolated secrets | Worker secrets per env (`BETTER_AUTH_SECRET`, `SENTRY_DSN`); GitHub environment `staging` with its own secrets. Gate checks presence. |
| Hyperdrive caching disabled | Created with `--caching-disabled`; gate reads the live config and refuses otherwise. |
| Sentry staging environment | `ENVIRONMENT=staging` / `VITE_ENVIRONMENT=staging`, release = git SHA, 100 % trace sampling on staging. |
| Pipeline | `.github/workflows/staging.yml`: config check → lint/typecheck → Cloudflare pre-check → migrate → full gate → SPA build with source-map upload → no `.map` left → deploy → 12-check verification → report artifact. |

## Planned verification (scripts/staging-verification.ts)

| # | Check | Staging result |
|---|---|---|
| 1 | Database connectivity (Worker → Hyperdrive → Neon) | not run |
| 2 | Migration execution (plus `verify-deployment.ts` applied-migration check) | not run |
| 3 | Authentication and session | not run |
| 4 | Tenant isolation | not run |
| 5 | Product and stock workflows | not run |
| 6 | Sales and refunds | not run |
| 7 | Read-after-write consistency | not run |
| 8 | Accounting postings | not run |
| 9 | Payroll calculations | not run |
| 10 | Subscription activation and expiration | not run |
| 11 | Hyperdrive configuration (gate) and no stale authorization reads | not run |
| 12 | Sentry receives a controlled exception, redacted | not run |

## Local rehearsal of the verifier (not a staging result)

To make sure the verifier itself works, it was run against `wrangler dev` (Workers runtime, local PostgreSQL through the Hyperdrive *local* connection string) with a local platform admin: **11 / 12 PASS, check 12 NOT RUN** (no Sentry credentials). Output: [`staging-verification-local-rehearsal.md`](staging-verification-local-rehearsal.md). Local PostgreSQL does not prove Cloudflare/Hyperdrive/Neon behaviour; this only proves the script's logic and that the application behaves as required on the Workers runtime.

## To run staging

Follow `docs/deployment-guide.md` → *Staging*, then trigger the **Staging** workflow. Attach the `staging-verification` artifact to this report and change the status above only if all 12 checks pass.
