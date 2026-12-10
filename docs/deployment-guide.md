# Deployment & operations

## Local development

Prerequisites: Node ≥ 22, pnpm 12, PostgreSQL 17 binaries (macOS: `brew install postgresql@17`, keg-only).

```bash
pnpm install
pnpm db:start                 # project-local cluster on :54329 (scripts/local-postgres.sh)
pnpm db:migrate && pnpm db:seed
cp apps/api/.dev.vars.example apps/api/.dev.vars   # set BETTER_AUTH_SECRET
pnpm dev                      # wrangler dev :8787 (Worker + Hyperdrive local) + Vite :5180
```

Open http://localhost:5180. To become a platform admin: register, then `PLATFORM_ADMIN_EMAIL=you@example.com pnpm db:seed`.

Tests: `pnpm test` (unit, PGlite integration, API, component; concurrency suite uses the local cluster's `bms_test` DB), `pnpm exec playwright test` (E2E against the running dev stack), `pnpm typecheck`, `pnpm lint`.

## Production (Cloudflare + Neon)

**Current production (set up 2026-12-06, free tiers):**

| Piece | Value |
|---|---|
| Worker | `business-management-system` (set by `env.production.name`) → https://business-management-system.sienghor.workers.dev |
| Database | Neon project `bms-production` (`aws-ap-southeast-1`, PostgreSQL 18), migrated and seeded |
| Hyperdrive | `bms-db` `c60c69ee2ec14be694ba86864c0b7b85`, caching **disabled** |
| File storage | **off** (`vars.FILE_STORAGE = "disabled"`): R2 needs billing on the account. Attachments answer 503; the nightly R2 backup skips with a notice. Neon point-in-time restore is the safety net until R2 is enabled. |
| Workers plan | Free. Paid ($5/month) is recommended once real users sign in a lot: password hashing can exceed the free plan's CPU time per request. |
| GitHub environment `production` | required reviewer, `main` only; secrets `CLOUDFLARE_ACCOUNT_ID`, `PRODUCTION_DATABASE_URL`; variable `APP_URL` |
| Still needed | `CLOUDFLARE_API_TOKEN`; Sentry (`SENTRY_DSN` Worker secret, `VITE_SENTRY_DSN`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT_WEB`) |

To turn file storage on later: enable R2, `wrangler r2 bucket create bms-files`, add the `r2_buckets` binding to
`env.production`, remove `FILE_STORAGE`, and add the `BACKUP_R2_*` secrets for nightly backups.


1. Create a Neon project (region near users, e.g. Singapore). Use the **direct** (non-pooled) connection string for Hyperdrive.
2. `pnpm --filter @bms/api exec wrangler hyperdrive create bms-db --connection-string="postgres://…" --caching-disabled` → put the id in `wrangler.jsonc` (`env.production.hyperdrive`).
   **Query caching must stay disabled** (audit F-06). Hyperdrive caches read queries for 60 s (+15 s stale) by default and does not invalidate them on writes, so signed-out sessions, deactivated members, changed permissions and entitlement changes would keep working for over a minute, and reads after writes could return old data. For an existing config: `wrangler hyperdrive update <id> --caching-disabled`. The deploy job runs `scripts/verify-deployment.ts`, which reads the actual config from Cloudflare (`wrangler hyperdrive get`) and refuses to deploy while caching is enabled, the id is still the placeholder, or its origin is not the database the migrations ran against.
   **Initial launch decision (Phase 8): one cache-disabled connection only.** Do not add a second, cached Hyperdrive binding unless there is a documented performance requirement *and* a clear split between safe read-only data and transactional/authorization data; it would need its own decision record and tests.
   After deploying, `scripts/staging-verification.ts` proves the behaviour: a deactivated member's next request is refused, and stock/sales are visible to the very next read.
3. `wrangler secret put BETTER_AUTH_SECRET --env production` (≥ 32 random bytes) and `wrangler secret put SENTRY_DSN --env production` (required — see *Error monitoring*).
   Optional email: `wrangler secret put RESEND_API_KEY --env production` and set `EMAIL_FROM` (a verified sender, e.g. `Acme <no-reply@acme.com>`) in `env.production.vars`. Without it, invitations/password-reset emails are disabled and admins create staff with temporary passwords.
   Optional Google sign-in (free; also how people who forgot their password get back in while email is off): create an OAuth client as in `docs/plans/google-sign-in.md`, then `wrangler secret put GOOGLE_CLIENT_ID --env production` and `wrangler secret put GOOGLE_CLIENT_SECRET --env production`. Without both, the Google button is hidden.
   Attachments: `wrangler r2 bucket create bms-files` (private; no public access).
4. Set `APP_URL` for production; attach the custom domain to the Worker.
5. Migrate: `DATABASE_URL=<neon direct url> pnpm db:migrate && pnpm db:seed` (run from CI before deploying the Worker).
6. `pnpm build && pnpm --filter @bms/api exec wrangler deploy --env production`.
7. Workers **Paid** plan is required (password hashing CPU, cron triggers, rate limiting).

### CI/CD (`.github/workflows/ci.yml`)

| Job | Runs on | Does |
|---|---|---|
| `verify` | every PR and push | install → lint → typecheck → all tests (PGlite + PostgreSQL 17 service for concurrency) → `pnpm build` (SPA + `wrangler deploy --dry-run` bundle) |
| `e2e` | after `verify` | PostgreSQL service → migrate + seed → Playwright journeys against `wrangler dev` + Vite |
| `deploy` | push to `main`, after both | **protected `production` environment** (add required reviewers) → `verify-deployment.ts --skip-db` (Cloudflare config) → migrate production DB → `verify-deployment.ts` (full gate) → SPA build with Sentry release + source-map upload → refuse leftover `.map` files → `wrangler deploy --env production --var SENTRY_RELEASE:<sha>` → health check requiring `monitoring: configured` |
| `staging` (`.github/workflows/staging.yml`) | manual (`workflow_dispatch`) | **protected `staging` environment** → same gates against the staging Worker/Neon → deploy `--env staging` → `staging-verification.ts` (12 checks) → report uploaded as an artifact |

Pull request runs cancel the older run of the same PR. Pushes to `main` each run on their own, so a production deploy waiting for approval does not hold up the checks of later merges. Deploys themselves still go one at a time (`deploy-production` group).

Repository configuration for the `production` environment:

| Kind | Name | Value |
|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | token with Workers Scripts:Edit, Hyperdrive, R2 |
| secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account id |
| secret | `PRODUCTION_DATABASE_URL` | Neon **direct** connection string (migrations and backups) |
| secret | `BACKUP_R2_ACCESS_KEY_ID` / `BACKUP_R2_SECRET_ACCESS_KEY` | R2 API token limited to the backup bucket |
| secret | `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT_WEB` | source-map upload for the release (token scoped to releases/source maps) |
| secret | `VITE_SENTRY_DSN` | frontend DSN (public by nature, kept as a secret for consistency) |
| variable | `APP_URL` | e.g. `https://app.yourdomain.com` (also set in `wrangler.jsonc`) |
| variable | `BACKUP_BUCKET` | default `bms-backups` |

The deploy job refuses to run (with a clear error) until these are set. Rollback: `pnpm --filter @bms/api exec wrangler rollback --env production`; migrations are additive, so the previous Worker version runs on the new schema.

## Staging (Phase 8)

Staging is a complete, separate copy: Worker `business-management-system-staging` (`wrangler.jsonc → env.staging`), its own Neon project **or branch**, its own Hyperdrive config, R2 bucket `bms-files-staging`, rate-limit namespaces 2001/2002, Worker secrets and Sentry environment `staging`. `verify-deployment.ts` refuses a staging config that shares a Hyperdrive config, bucket or rate-limit namespace with production.

One-time setup (needs your Cloudflare, Neon and Sentry accounts):

1. Neon: create a `staging` branch (or project). Copy its **direct** connection string.
2. `pnpm --filter @bms/api exec wrangler hyperdrive create bms-db-staging --connection-string="<staging direct url>" --caching-disabled` → put the id in `env.staging.hyperdrive`.
3. `wrangler r2 bucket create bms-files-staging`; set `env.staging.vars.APP_URL` to the staging origin and attach that domain to the staging Worker.
4. `wrangler secret put BETTER_AUTH_SECRET --env staging` (different from production) and `wrangler secret put SENTRY_DSN --env staging`.
5. Sentry: two projects (Worker, Vue) or one; environments `staging` and `production` are set automatically from `ENVIRONMENT` / `VITE_ENVIRONMENT`.
6. GitHub environment `staging`: secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `STAGING_DATABASE_URL`, `SENTRY_AUTH_TOKEN`, `SENTRY_ORG`, `SENTRY_PROJECT`, `SENTRY_PROJECT_WEB`, `VITE_SENTRY_DSN`, `STAGING_ADMIN_EMAIL`, `STAGING_ADMIN_PASSWORD`; variable `STAGING_URL`. Create the staging platform admin once: register on staging, then `PLATFORM_ADMIN_EMAIL=… DATABASE_URL=<staging url> pnpm db:seed`.
7. Run the **Staging** workflow. It fails closed at the first unmet requirement.

Running the checks by hand:

```bash
cd apps/api
DATABASE_URL=<staging direct url> pnpm exec tsx scripts/verify-deployment.ts --env staging
BASE_URL=https://staging.example STAGING_ADMIN_EMAIL=… STAGING_ADMIN_PASSWORD=… \
  SENTRY_AUTH_TOKEN=… SENTRY_ORG=… SENTRY_PROJECT=… \
  pnpm exec tsx scripts/staging-verification.ts --expect-env staging --report staging-verification.md
```

The 12 post-deploy checks: database connectivity through Worker → Hyperdrive → Neon; Phase 8 schema present; authentication and session (wrong password, sign-out effective immediately); tenant isolation; product and stock; sales and refunds; read-after-write (five consecutive authoritative reads, sale → next request sees the stock change); accounting postings (trial balance balanced); payroll (Oct 2027 pension 4% + 4% at the ceiling); subscription activation and expiration (next request 402); Hyperdrive staleness (deactivated member refused on the next request); Sentry receives a controlled exception, correlated by request id, with every planted sensitive value absent. Any check that cannot run (missing credential) is reported **NOT RUN**, and the run is not a pass.

## Error monitoring (Phase 8)

| | Local development / tests | Staging | Production |
|---|---|---|---|
| Worker `SENTRY_DSN` (secret) | not set → disabled | required | required |
| `SENTRY_RELEASE` | — | `--var SENTRY_RELEASE:<git sha>` at deploy | same |
| `SENTRY_TRACES_SAMPLE_RATE` (var) | — | 1 | 0.1 |
| Web `VITE_SENTRY_DSN`, `VITE_ENVIRONMENT`, `VITE_SENTRY_RELEASE` | not set → disabled | build env | build env |
| Source maps | `hidden`, local only | uploaded, deleted from `dist` | uploaded, deleted from `dist` |
| Workers Observability + real-time Issues | — | enabled in `wrangler.jsonc` | enabled in `wrangler.jsonc` |

`GET /api/v1/health` returns `{ status, environment, release, monitoring }` where `monitoring` is `configured`, `disabled` (dev/test) or `missing` (staging/production without a DSN — the deploy smoke test fails on anything but `configured`). A super admin can trigger a controlled exception with `POST /api/v1/platform/monitoring/test-error {"verificationId": "…"}` (used by the staging verification). Redaction rules: `docs/system-architecture.md` → *Error monitoring*.

## Security checklist

* Secrets only in Wrangler secrets / `.dev.vars` (git-ignored); logger redacts password/secret/token/cookie keys.
* Secure, HttpOnly, SameSite=Lax cookies in staging/production; Origin check on state-changing requests.
* Rate limiting bindings: auth 20/min/IP, API 600/min/user.
* Platform admin scope is separate (`platform_admins` table); grant via seed with an explicit email.
* Tenant isolation: every service query filters by `organization_id` or goes through an ownership-checked parent; `test/tenant-isolation.test.ts` proves foreign ids are rejected as *not found* (reads, mutations and ids embedded in request bodies) and never appear in another tenant's lists.
* Uploaded files: type allow-list, 10 MB cap, private R2 keys, `sandbox` CSP on download; password reset/invite tokens are single-use, expire in 1 h and are never logged in production.

## Backups & retention

* Neon point-in-time restore (set the maximum history retention your plan allows).
* Nightly logical backup (`.github/workflows/backup.yml`, 02:30 Phnom Penh): `scripts/backup.sh` runs `pg_dump -Fc`, verifies the archive is restorable (`pg_restore --list`), records its SHA-256 and uploads it to the private `bms-backups` R2 bucket. Add an R2 lifecycle rule retaining objects ≥ 7 years (accounting record retention) and enable bucket lock if your plan allows.
* Quarterly restore drill: download an archive, create a scratch Neon branch/database, run `scripts/restore-drill.sh <archive> <scratch url>`. It restores and checks that every posted journal balances and every stock balance equals its movement history. (It refuses URLs containing `prod`.)
* Local check: `DATABASE_URL=postgres://postgres@localhost:54329/bms SKIP_UPLOAD=1 BACKUP_DIR=/tmp/bk bash scripts/backup.sh`.
* Never run destructive migrations without expand/contract; financial tables are append-only by trigger.
