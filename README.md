# Business Management System

A modular, subscription-based business management SaaS: free **Stock Management** (products, inventory, POS, reports, users & roles) with paid **Finance & Accounting**, **Tax** and **Payroll** modules on a proper double-entry foundation. Cambodia-first (KHR, VAT, salary tax, NSSF), multi-tenant, built for Cloudflare Workers + Neon PostgreSQL.

| | |
|---|---|
| Frontend | Vue 3, TypeScript, Vite, Vue Router, Pinia, TanStack Query, motion-v, Lucide |
| Backend | Hono on Cloudflare Workers, Zod, Drizzle ORM, Better Auth |
| Database | PostgreSQL (Neon) via Hyperdrive; PGlite for tests |
| Monorepo | pnpm workspaces: `apps/{api,web}`, `packages/{shared,contracts,database,design-tokens,ui}` |

## Quick start

```bash
pnpm install
pnpm db:start && pnpm db:migrate && pnpm db:seed
cp apps/api/.dev.vars.example apps/api/.dev.vars   # then set BETTER_AUTH_SECRET
pnpm dev                                           # http://localhost:5180
```

Quality gates: `pnpm lint` · `pnpm typecheck` · `pnpm test` · `pnpm exec playwright test`.

## Documentation

* [Product requirements & assumptions](docs/product-requirements.md)
* [System architecture](docs/system-architecture.md) · [Decisions](docs/decisions.md)
* [Database design](docs/database-design.md)
* [Packages & entitlements](docs/package-entitlements.md)
* [Accounting rules](docs/accounting-rules.md) · [Cambodia tax configuration](docs/cambodia-tax-configuration.md)
* [Business workflows](docs/business-workflows.md)
* [API conventions](docs/api-documentation.md)
* [Design system](docs/design-system.md)
* [Deployment & operations](docs/deployment-guide.md)
* [Delivery status](docs/status.md)
