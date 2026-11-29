# System architecture

## Shape: a modular monolith on Cloudflare

```
Browser (Vue 3 SPA)                      Cloudflare Worker (single deployment)
┌──────────────────────────┐   /api/*    ┌──────────────────────────────────────────────┐
│ apps/web                 │ ──────────▶ │ apps/api  (Hono)                              │
│  router guards (UX only) │             │  middleware: requestId → security headers →  │
│  TanStack Query cache    │             │  origin check (CSRF) → db → session →        │
│  @bms/ui components      │             │  rate limit → tenant → requires(permission)  │
└──────────────────────────┘             │  modules/<module>/{domain,application,       │
        ▲ static assets                  │           infrastructure,presentation}       │
        └── Workers Static Assets ◀──────│                                              │
                                         └───────────────┬──────────────────────────────┘
                                                         │ postgres.js over TCP
                                                    Hyperdrive (pooling, caching)
                                                         │
                                                    Neon PostgreSQL
```

* **One Worker** serves both the SPA (Workers Static Assets, SPA fallback) and the API (`run_worker_first: ["/api/*"]`). Same origin → no CORS, cookies are first-party.
* **PostgreSQL** (Neon) through **Hyperdrive**. D1 is deliberately not used: accounting needs real transactions, row locks, `NUMERIC`, constraints and triggers.
* **Modular monolith**: modules have clear boundaries and could be extracted later; today they deploy together for simplicity and atomic cross-module transactions (a sale and its journal entry commit together).

## Packages

| Package | Responsibility |
|---|---|
| `packages/shared` | Exact decimal arithmetic (big.js), currencies, error types, business-timezone date helpers. No framework code. |
| `packages/contracts` | Module/feature catalog, permission catalog + role templates, Zod request schemas. Shared by API (validation) and web (forms) — validation is never duplicated by hand. |
| `packages/database` | Drizzle schema (single source of truth), SQL migrations (incl. integrity triggers), idempotent platform seed, client factory, PGlite test harness. |
| `packages/design-tokens` | CSS custom properties + OKLCH palette generator with WCAG contrast enforcement. |
| `packages/ui` | Vue component library (37 components) — router/session agnostic via an injected `UiConfig`. |
| `apps/api` | Hono app: middleware, modules, composition root, scheduled jobs. |
| `apps/web` | Vue SPA: app shell, routes, module views. |

## Backend module anatomy

```
modules/inventory/
  domain/          pure rules: costing.ts (moving average), stock-policy.ts — unit tested, no I/O
  application/     use cases + transactions: stock-ledger.ts, stock-operation-service.ts, …
  infrastructure/  repositories (Drizzle + parameterized SQL)
  presentation/    routes.ts — validation, guards, HTTP mapping only
```

Rules enforced by convention and review:
* Routes never compute business values; they validate (shared Zod contract), guard, call a service, shape the response.
* Services own transaction boundaries (`db.transaction`) and pass the **transaction** (`tx`) to every read inside it. (PGlite tests are single-connection and deadlock on violations — a useful canary.)
* Repositories are constructed with an `organizationId`; tenant scoping is not optional.
* Pure domain functions (costing, sale calculator, entitlements, CSV parsing) carry the business math and have focused unit tests.

## Request pipeline & authorization

1. `originCheck` rejects cross-site state-changing requests (CSRF defense for cookie sessions).
2. `session` resolves the Better Auth session cookie.
3. `tenant` resolves `X-Organization-Id`, verifies an **active membership** in an **active organization**, loads permissions (union of the member's roles) and the **entitlement snapshot**. Unknown and foreign organizations get the same 403 (no tenant enumeration). Members with a temporary password are blocked until they change it.
4. `requires(...permissions)` on every protected route checks **both** that the organization is entitled to the feature behind the permission (read access for GET, full access otherwise) **and** that the member holds the permission. Owners hold all permissions; entitlements still apply to owners.

Frontend guards and `PermissionGate`/`FeatureGate` are UX only — the API is authoritative.

## Cross-module integration: in-transaction domain events

Modules never reach into each other for side effects. A module publishes an event inside its transaction (`publish(tx, scope, 'sale.completed', …)`); subscribers registered in `modules/integrations.ts` run in the same transaction. Example: Finance subscribes to `sale.completed` and posts revenue/COGS **only if the business is entitled**; if posting fails, the sale rolls back. Ports (`SaleTaxResolver`, `CashSessionLocator`) let Sales use Tax/Finance capabilities without importing them.

## Registration and onboarding (Phase 8, audit F-16)

Creating a business spans four modules. It is orchestrated by `modules/onboarding/application/business-onboarding.ts` (`BusinessOnboarding`), which depends **only on ports** (`onboarding/application/ports.ts`) and owns the single transaction:

```
POST /registration ─▶ identity routes ─(BusinessProvisioner port)─▶ BusinessOnboarding.provisionBusiness(db, owner, …)
                                                                      │ one transaction
          tenancy  ◀─ OrganizationProvisioning: business + default location ─┤
   access-control  ◀─ RoleProvisioning: default roles, returns owner role ───┤
          tenancy  ◀─ OrganizationProvisioning: owner membership + owner role ┤
          tenancy  ◀─ default units ──────────────────────────────────────────┤
    subscriptions  ◀─ PlanProvisioning: free (default) plan ────────────────┤
          tenancy  ◀─ audit "organization.created" ────────────────────────────┘
```

* The composition root (`modules/integrations.ts → createBusinessOnboarding()`, injected in `app.ts` via `createIdentityRoutes(...)`) binds each port to the owning module's implementation. Identity defines its own `BusinessProvisioner` port and imports no tenancy/access-control/subscriptions internals.
* Subscriptions no longer imports access control: plan changes call an `EntitlementChangeHandler` port (registered in `integrations.ts` to install module role templates). It fails closed if unregistered.
* Atomicity is unchanged: every business record is created in one transaction; any failure (e.g. no default plan configured) rolls all of it back (`test/onboarding.test.ts`). The Better Auth account is created first, outside that transaction, as before — if business creation fails, the signed-in user can retry with `POST /organizations`.
* `test/architecture.test.ts` now asserts: **no module-level import cycles at all** (the Phase 7 `KNOWN_CYCLE` allowance is gone); **no runtime (value-import) cycles between any two source files**; **no dynamic `import()`** that could hide a dependency; platform-core modules import each other only through `application/` or `domain/`; onboarding imports no other module. These checks were verified to fail on the Phase 7 baseline and on a deliberately planted cycle.

## Error monitoring (Phase 8, audit F-18)

Sentry on both tiers, plus Cloudflare Workers Observability with real-time **Issues** enabled (`observability.issues.enabled` in every environment, query strings redacted from Workers logs).

* **Worker** (`@sentry/cloudflare`, `withSentry` around fetch + scheduled): unhandled exceptions, every 5xx response from `errorResponse`, failed cron jobs; tags `request_id` (also returned as `X-Request-Id` and in every error body), `route` (pattern), `method`, `organization_id`, user id only; `environment` = `ENVIRONMENT`, `release` = `SENTRY_RELEASE` (git SHA at deploy) or the Worker version id. Expected 4xx are not incidents.
* **Vue** (`@sentry/vue`): app errors, router tracing with the route **pattern** (`/sales/:id`, never ids or query strings) and trace propagation to `/api/*` only, so browser and Worker spans join one trace; opaque user/business ids only. Source maps are built `hidden`, uploaded to Sentry for the release in CI and deleted from `dist`; CI refuses to deploy if any `.map` remains.
* **Redaction** (`packages/shared/src/monitoring.ts`, used by both): request bodies and cookies dropped, headers reduced to an allow-list, sensitive query parameters and field names redacted at any depth (passwords, tokens, cookies, PINs, bank/card numbers, salary/payroll, employee ids, NSSF, tax ids, amounts/balances, email/phone/address), credential-like strings removed from messages.
* No credentials → nothing initialised (local dev, tests). Staging/production must have `SENTRY_DSN`: `/health` reports `monitoring: missing`, and `scripts/verify-deployment.ts` refuses to deploy.

## Data integrity strategy

* Money `NUMERIC(19,4)`, quantity `NUMERIC(20,6)`, unit cost `NUMERIC(24,8)`, FX `NUMERIC(24,10)`. Values travel as strings; arithmetic uses `@bms/shared` decimals.
* Stock: `inventory_movements` is an append-only ledger (DB trigger) — the source of truth. `inventory_balances` is a projection updated in the same transaction, rows locked `FOR UPDATE` in deterministic order. Verified with concurrent checkouts against real PostgreSQL.
* Journals: a trigger rejects posting unbalanced entries, entries in closed periods, edits/deletes of posted entries, and postings to header accounts or other tenants' accounts.
* Document numbers are gap-free per organization (`document_sequences` row lock).
* Sales support `Idempotency-Key`; journal postings are idempotent per `(source_type, source_id, source_event)`.

## Scaling notes

* Hyperdrive pools upstream connections; each request opens a small postgres.js pool (`max: 5`).
* Heavy reports are single parameterized SQL statements with CTEs and indexes on `(organization_id, date)`.
* Scheduled Worker (`crons`) applies subscription lifecycle transitions; recurring expenses join it in Phase 4.
* Better Auth's default scrypt hashing needs the Workers **Paid** plan CPU budget (Free plan's 10 ms CPU is not enough for sign-up/sign-in).
