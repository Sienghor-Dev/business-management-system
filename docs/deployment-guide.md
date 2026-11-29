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

1. Create a Neon project (region near users, e.g. Singapore). Use the **direct** (non-pooled) connection string for Hyperdrive.
2. `pnpm --filter @bms/api exec wrangler hyperdrive create bms-db --connection-string="postgres://…" --caching-disabled` → put the id in `wrangler.jsonc` (`env.production.hyperdrive`).
   **Query caching must stay disabled** (audit F-06). Hyperdrive caches read queries for 60 s (+15 s stale) by default and does not invalidate them on writes, so signed-out sessions, deactivated members, changed permissions and entitlement changes would keep working for over a minute, and reads after writes could return old data. For an existing config: `wrangler hyperdrive update <id> --caching-disabled`. The deploy job runs `scripts/hyperdrive-config.ts`, which reads the config from Cloudflare and refuses to deploy while caching is enabled or the id is still the placeholder.
   After the first deploy, verify on staging: deactivate a member and confirm their next request returns 403 within a second.
3. `wrangler secret put BETTER_AUTH_SECRET --env production` (≥ 32 random bytes).
   Optional email: `wrangler secret put RESEND_API_KEY --env production` and set `EMAIL_FROM` (a verified sender, e.g. `Acme <no-reply@acme.com>`) in `env.production.vars`. Without it, invitations/password-reset emails are disabled and admins create staff with temporary passwords.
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
| `deploy` | push to `main`, after both | **protected `production` environment** (add required reviewers) → migrate production DB → `wrangler deploy --env production` → health check (fails with rollback hint) |

Repository configuration for the `production` environment:

| Kind | Name | Value |
|---|---|---|
| secret | `CLOUDFLARE_API_TOKEN` | token with Workers Scripts:Edit, Hyperdrive, R2 |
| secret | `CLOUDFLARE_ACCOUNT_ID` | Cloudflare account id |
| secret | `PRODUCTION_DATABASE_URL` | Neon **direct** connection string (migrations and backups) |
| secret | `BACKUP_R2_ACCESS_KEY_ID` / `BACKUP_R2_SECRET_ACCESS_KEY` | R2 API token limited to the backup bucket |
| variable | `APP_URL` | e.g. `https://app.yourdomain.com` (also set in `wrangler.jsonc`) |
| variable | `BACKUP_BUCKET` | default `bms-backups` |

The deploy job refuses to run (with a clear error) until these are set. Rollback: `pnpm --filter @bms/api exec wrangler rollback --env production`; migrations are additive, so the previous Worker version runs on the new schema.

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
