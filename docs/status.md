# Delivery status

## Phase 0 — Audit ✅
Greenfield: the directory was empty (no code, schema or configuration to preserve). Toolchain installed: pnpm 12, PostgreSQL 17 (project-local cluster), Playwright Chromium.

## Phase 1 — Architecture foundation ✅
Docs in `docs/`: PRD with assumptions, architecture, database design + ERD, entitlement matrix, accounting posting rules, Cambodia tax configuration, workflows, API conventions, design system, deployment, decision log.

## Phase 2 — Platform foundation ✅
Better Auth sessions; registration + onboarding; multi-tenant membership with uniform 403 for foreign tenants; action-level RBAC with default + module role templates; feature-derived entitlement guard; plans/modules/features/limits/prices as data; subscription lifecycle (8 states, manual + scheduled transitions, history); overrides; platform admin API + UI; audit log (append-only); design tokens with AA-enforced theming; 38-component UI library.

## Phase 3 — Free Stock Management ✅
Dashboard; products (variants, CSV import/export, barcode, minimum stock, tracking toggle); categories (tree) & units; stock operations with reasons/references; immutable movement ledger + locked balances; negative-stock policy; low-stock notifications; stock counts; transfers; POS (search/scan, discounts by permission, mixed KHR/USD cash, card/transfer/KHQR, idempotent checkout, receipts/print); voids; partial refunds with restock; sales history; operational reports with CSV; users/roles UI; branding; exchange rates; subscription marketplace.

### Verification
| Suite | Result |
|---|---|
| Domain unit tests (decimal, dates, entitlements, costing, sale calculator, CSV, theme contrast) | ✅ |
| PGlite integration + API tests (Scenarios A, B, H, I + voids/refunds/counts/import/variants/FX/idempotency) | ✅ 56 |
| Real PostgreSQL concurrency (8 concurrent checkouts for 3 units → exactly 3; no lost updates) | ✅ 2 |
| UI component tests + navigation tests | ✅ 11 |
| Playwright E2E (Scenario A through the UI on the Workers runtime) | ✅ |
| `pnpm lint`, `pnpm typecheck` (6 packages) | ✅ |

## Phase 4 — Finance & Accounting ✅
Posting engine (idempotent, balanced, period-checked), Cambodia chart of accounts + mappings, sales/refund/void/stock postings, suppliers & purchases (landed cost, partial receipts via transit account, returns with price variance, FX payments), expenses (approval accrual, payments, VAT, withholding, recurring + cron), cash & bank (transfers, reconciliation), cash register sessions with variance approval, customers & receivables, opening balances with validation, period close/reopen with checklist and year-end closing, financial statements and reports. API tests: Scenarios C, D, E, G.

## Phase 5 — Tax & Payroll ✅
Versioned VAT codes/rates, tax profile, withholding rules, salary tax (resident progressive, non-resident flat, FBT), NSSF with floor/ceiling; employees, effective-dated compensation, allowances, advances, payroll runs (calculate → approve accrual → pay), payslips. API test: Scenario F (figures match hand calculation).
## Phase 6 — Reporting & administration ✅
OpenAPI 3.1 document generated from the live router (`/api/v1/openapi.json`, with permissions and package features per operation); receipt/invoice attachments on expenses and purchases (private R2, retained after approval/posting); email abstraction (Resend adapter, dev console, disabled-safe in production) with forgot/reset password pages and email invitations for staff; printable statements, payslips, journals and receipts (browser Save as PDF); mobile pass (two-column KPI grid, sticky POS charge bar, header overflow).

## Phase 7 — Final quality & deployment ✅ (code) · ⏳ (accounts)
CI (lint, typecheck, tests with a PostgreSQL service, bundle dry-run, Playwright E2E), guarded production deploy through a protected GitHub environment with migrations first and a health check, nightly verified backups to R2 plus a restore drill script with integrity checks, tenant-isolation security tests and a query audit. Production bundle: 646 KiB gzip.

### Requirement gap review (after Phase 7) ✅
| Gap | Resolution |
|---|---|
| Repository pattern only in 3 modules | Every module has repositories; services and routes contain no SQL (enforced by `test/architecture.test.ts`) |
| Costing method not a visible setting | Accounting policies tab; costing-policy registry; locked once stock is valued |
| No explicit bank deposit / withdrawal | "Move money" → Deposit cash to bank / Withdraw cash from bank, direction-checked |
| PDF only via browser print | Server-generated PDFs for all financial reports, trial balance, payroll summary and payslips (Khmer shaped correctly) |
| Generic API response documentation | Inferred response schemas for 202 of 206 operations |

Found and fixed during this work: PATCH requests silently reset omitted fields to defaults (Zod `.partial()`); low-stock alerts were never raised after a product edit (same cause); the expense "Already paid" option could be dropped while still reporting success; salary-tax brackets were read across organizations (filtered before display); float comparisons on a loan instalment and exchange rate; exchange-rate deletion was not audited; `/reports/products` redirected instead of returning JSON.

### Verification
| Suite | Result |
|---|---|
| Package unit/component tests | ✅ 30 |
| API: integration + API tests (Scenarios A–I, attachments, email, OpenAPI, tenant isolation, PDFs, endpoint coverage, partial updates, architecture) + real-PostgreSQL concurrency | ✅ 136 |
| Playwright: free journey; finance/payroll journey; operations journey; cash deposit + accounting policies + PDF download (Workers runtime) | ✅ 4 |
| `pnpm lint`, `pnpm typecheck`, `pnpm build` (Worker bundle 1.2 MB gzip) | ✅ |

## Independent audit (2026-11-29) and fixes
An independent audit (`docs/audits/audit-report-phase-7.md`) found 18 issues (6 P1). All were verified and fixed in priority order with regression tests; see `docs/audits/fix-tracking-phase-7.md`. Highlights: balanced partial VAT refunds and exact refund remainders; refunds of credit sales settle the receivable first; closed periods and the books start can no longer be bypassed (also enforced by a trigger); the ledger keeps recording during a Finance lapse; NSSF bands are versioned and apply to all three schemes; Hyperdrive must run with caching disabled (deploy gate); idempotent checkout under concurrent retries; ledger-based AR/AP aging; expense self-approval policy; VAT return bases. Open: F-06 staging check and F-18 need your accounts; F-13 prepayment of tax on income and the F-16 platform-core cycle need a decision.

## Phase 8 — Final audit resolution & staging readiness ✅ (code) · ⏳ (staging, adviser review)
Baseline committed and tagged (`phase-7-baseline`); work on branch `phase-8`. Implemented: monthly prepayment of tax on income with exemptions, QIP holidays, annual settlement, credit carry-forward and minimum-tax interaction (F-13); registration through an onboarding orchestrator with ports — no module or runtime import cycles remain (F-16); NSSF thresholds with sources, pension 4% + 4% from Oct 2027, verification status and audited change history (F-05/F-11); full deploy gate against Cloudflare/Neon (F-06); Sentry on Worker and Vue plus Workers Issues, with redaction (F-18); configurable self-approval and second approval; explicit AR/AP aging allocation; separate staging environment, workflow and 12-check verifier.

| Suite | Result |
|---|---|
| API (incl. real-PostgreSQL concurrency) | ✅ 252 / 252 (was 183) |
| Packages + web | ✅ 41 / 41 (was 32) |
| Audit reproductions | ✅ 12 / 12 |
| E2E | ✅ 4 / 4 |
| Lint / typecheck / build | ✅ 0 errors / 7 of 7 / OK (1.35 MB gzip) |
| Staging | ⏸ **not executed** — needs accounts |

Reports: `docs/reports/` (implementation, regression, staging, production blockers). **Not production-ready** — see `docs/reports/production-blockers.md`.

## What needs your accounts (not doable from code)
* Staging first (Phase 8): Neon staging branch, staging Hyperdrive (`--caching-disabled`), R2 `bms-files-staging`, Sentry projects, GitHub `staging` environment — then run the **Staging** workflow (`docs/deployment-guide.md` → *Staging*).
* Create the Neon project and Hyperdrive config; put the Hyperdrive id and your domain (`APP_URL`) in `apps/api/wrangler.jsonc` (`env.production`).
* Create R2 buckets `bms-files` and `bms-backups` (+ lifecycle rule ≥ 7 years on backups).
* Add the GitHub `production` environment secrets/variables listed in `docs/deployment-guide.md`, and required reviewers.
* Optional: a Resend account and verified sender domain for email (`RESEND_API_KEY`, `EMAIL_FROM`).
* Optional: a Google OAuth client for "Continue with Google" (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`; free; steps in `docs/plans/google-sign-in.md`).
* Have a Cambodian tax adviser review the seeded tax configuration (`docs/cambodia-tax-configuration.md`) before relying on it for filings — the system does not claim GDT certification.

## Possible next steps
* A payment provider for subscription billing (none was specified; plan changes are recorded by platform admins).
* Emailing payslips (the PDF and email pieces both exist).

## CRM & Customers ✅ (branch `crm-customers`)
Customer profiles on the Free plan: Customers page (search by name, phone digits or email; tags; sort by name, recent visits or top spenders), profile with visits, total spent, average basket, favourite products, purchase history, birthday and notes; all-or-nothing CSV import with line errors, and export; at the till a search-as-you-type customer picker with quick add (cashiers may add name and phone only) or a name for one receipt. Loyalty points as the paid CRM & Loyalty add-on: rules (spend per point, point value, minimum), points earned on the amount paid, spent at the till as an order discount, returned on void, taken back proportionally on refund, manager adjustments with a reason, full history, double spending blocked by a row lock. Credit sales and customer payments remain Finance features; `/finance/customers` redirects to `/customers`. Plan: `docs/plans/crm-customers.md`.

## Offline selling ✅ (branch `offline-selling`)
First piece of the Advanced POS add-on (14-day trial). The till saves the catalogue, promotions, tax rates, today's rate and customers on the device and keeps selling without internet: cash, card, transfer and KHQR, saved customers, provisional receipt `OFF-<device>-<n>` (printable). Prices are calculated with the same shared code as the server (`@bms/shared` sale calculator, promotions, change). Sales wait on the device (IndexedDB) and are sent oldest first with their Idempotency-Key when the connection returns, so a sale is never recorded twice; the sign-in is kept so the app opens offline, and a service worker keeps the app's files (production builds). The server records each sale at the time it was sold (business date, tax, register session) and flags differences for a manager: stock below zero, price changed, total differs, register closed since. Sales it cannot record (too old, future, inactive product, short payment, points, closed period) are kept as issues; **Offline review** lists both. Not offline: Pay later, points, voids, refunds, new customers. The register cannot be closed while sales are waiting on the device. Plan: `docs/plans/offline-selling.md`.

## Item options ✅ (branch `item-options`)
Second piece of the Advanced POS add-on. Option groups (e.g. Size: exactly 1; Toppings: up to 3) with options that change the price, a default and a shown/hidden switch, managed on **Item options** and offered per product (product page) or on a whole category. At the till a picker opens for products with options (required groups, defaults, live price); different choices are separate lines, and every line can carry a note ("less ice"). The server checks the choices and prices options into the unit price, so promotions and discounts apply to the whole item; what was chosen is copied onto the sale, receipt and sale page. Works offline (options are in the saved catalogue). Options sold report on Reports. Ingredient stock per option is left for a later recipes piece. Plan: `docs/plans/item-options.md`.

## Tables and open bills ✅ (branch `tables-open-orders`)
Third piece of the Advanced POS add-on. Tables per store, grouped by area, set up on **Tables** (one by one or "1 to 12 in Inside"). At the till a **Tables** view shows each table free or with its bill's total, items and time open, plus bills kept under a name ("Grab #1823"). A bill is the cart, saved to the server shortly after each change so every device sees it; a device holding an older copy is refused and reloads. A counter sale can be kept as an open bill. Bills move between tables, are paid whole or by item (each part is its own sale and receipt, the rest stays open), or are cancelled (a reason is needed when items are on it; managers see cancelled bills). Paying checks the bill's version and closes it in the sale's transaction, so a bill is never paid twice. Stock is taken when paid; open bills need the internet. The receipt and sale page name the table. Plan: `docs/plans/tables-open-orders.md`.

## Printers and cash drawer ✅ (branch `printers-drawers`)
Fourth piece of the Advanced POS add-on. In Chrome or Edge a till connects a USB (or serial) thermal receipt printer under **Printers**; receipts and tickets are drawn as pictures and sent as ESC/POS raster images, so Khmer and the riel sign print. Per device: paper width (58/80 mm), after a sale (ask, always print, only on request) and whether a cash drawer is plugged into the printer; the drawer opens on sales paid in cash (online or offline), and **Open the cash drawer** at the till needs `drawer.open` and a reason (logged). Kitchen and bar **stations** (managers) print the items of their categories: a bill sends what is new when the cashier presses Send, leaves the bill or takes payment; items taken off print as a void ticket; cancelling voids what was sent; a counter sale sends its items when completed online. Tickets wait on the server until a device printing for the station collects them (exclusive claim; one tab per browser); **Kitchen tickets** lists today's with Print again. Other browsers keep the print dialog. Plan: `docs/plans/printers-drawers.md`.

## Packages for Cambodia ✅ (branch `cambodia-packages`)
Research across Cambodian POS vendors, regional SaaS pricing and Cambodian SME economics showed the add-on pile ($65 a month for everything) was far above the local $9–25 for a shop, and that local vendors sell tiers. Paid features are now two tiers on top of Free: **Pro** $9/month (offline selling, item options, tables, printers and drawer, loyalty; 10 users, unlimited products) and **Business** $25/month (Pro + finance, tax and payroll; 20 users), plus the **Multi-branch** add-on at $12. Yearly is ten months' price. Migration `0017` moved live Finance subscriptions to Business and Advanced POS / CRM & Loyalty subscriptions to Pro (with a `plan_changed` event), moved open activation requests, retired the old plans, and renamed the first tier "Free". The subscription page shows tiers ("Everything in Pro, plus …"), yearly prices and add-ons separately, and marks plans already covered ("Included in Business"). Plan and research: `docs/plans/cambodia-packages.md`.

## Prices in riel ✅ (branch `riel-prices`)
Every paid plan also has a riel price (Pro ៛36,000, Business ៛100,000, Multi-branch ៛48,000 a month; yearly ten months), set at ៛4,000 per dollar and rounded for KHQR. They are prices of their own, not converted at the day's rate. The subscription page shows them under the dollar price; Plans & modules has riel monthly and yearly fields, and saving a plan keeps both currencies. Migration `0018` adds them to existing databases.


## Three plans ✅ (branch `three-plans-google-sign-in`)
Packaging simplified to three plans: **Free**, **Pro** $9/month (every feature for one branch; 20 users) and **Multi-branch** $19/month (every feature, unlimited branches and users); riel ៛36,000 and ៛76,000; yearly ten months. Migration `0019` gives Pro everything Business sold, moves live Business subscriptions to Pro (`plan_changed` event), moves open requests, archives Business, and turns Multi-branch from an add-on into the top plan with versioned new prices (existing Multi-branch subscribers keep their old price until renewed). Plan: `docs/plans/three-plans.md`.

## Continue with Google ✅ (branch `three-plans-google-sign-in`)
Staging and production have no email provider, so "Forgot password?" emails were never sent, but the page still said "Check your email". Now: **Continue with Google** on sign-in and **Sign up with Google** on registration (Better Auth Google provider, shown only when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set; public `GET /sign-in-options`). A Google account whose address Google has verified opens the existing account with that email; because our passwords were never email-verified, linking removes the old password and its sessions (and clears temporary-password flags), so nobody who registered with someone else's address keeps access. **My account** lets a Google-only user set a password (`POST /me/password/new`). When email cannot be delivered, Forgot password explains the ways that work (Google, or ask the owner to reset a staff password) instead of pretending to send a link. Plan: `docs/plans/google-sign-in.md`.


## Recipes and ingredients ✅ (branch `feature-backlog`)
Products made to order have a recipe (Latte = 18 g beans + 0.2 L milk + 1 cup) and item options can add or swap ingredients (Large +0.1 L milk; Oat −0.2 L milk +0.2 L oat milk). A sale takes the ingredients off the selling store's stock in its transaction and costs the line by them; voids and restocked refunds put them back at their cost. Ingredients are products with **Sold at the till** off, hidden from the till and offline catalogue. Recipe card on the product page (with cost of one), **Ingredients** on Item options, ingredients used on the sale page. Pro feature `pos_advanced.recipes`, permission `recipes.manage`, migration `0020`. Plan: `docs/plans/recipes.md`.

## Restaurant extras ✅ (branch `feature-backlog`)
Tables laid out on a **floor plan** per area (drag or arrow keys, size, square or round, seats) and drawn that way at the till; **merge** one bill into another (same dishes combine, kitchen state kept); **split evenly** at payment, guest by guest, any method each, one sale with every payment; a **service charge** percentage on bills or every sale, as its own taxed sale line (managers can take it off); **tips** at payment, owed to staff (account 2410), shown in the Cashiers report and on receipts. Inside Pro feature `pos_advanced.tables`, migration `0021`. Plan: `docs/plans/restaurant-extras.md`.

## Item-option extras ✅ (branch `feature-backlog`)
**Promotions on options**: a promotion can apply to item options, taking its discount off the price they add ("free pearls" = 100% off Pearls); still one promotion per item, the best. **Tax by option**: an option can tax the item with another code (Take away zero-rated); two options setting different codes are refused. Both priced identically offline. Inside Pro feature `pos_advanced.options`, migration `0022`. Plan: `docs/plans/option-extras.md`.

## More offline ✅ (branch `feature-backlog`)
Offline the till now also **adds new customers** (created with their first sale, or matched by phone), sells on **pay later**, uses **loyalty points** (priced from the saved balance; points gone meanwhile become a flagged discount), **voids** a sale still waiting or one already recorded today, **refunds** from today's recorded sales (once per key, dated when done), and keeps **editing the open bill** (saved on reconnect; changes merged onto a newer copy instead of lost). Inside Pro feature `pos_advanced.offline`, migration `0023`. Plan: `docs/plans/offline-more.md`.

## Devices in the browser ✅ (branch `feature-backlog`)
**Kitchen screen** with bump (stations set to show on a screen instead of printing; Done or keys 1–9; bring back; permission `kitchen.display`), **customer screen** in a second window (cart, total, thanks and change; works offline), **labels** with Code 128 barcodes through the print dialog at any label size, and a **scale** over Web Serial that weighs items sold by weight as they are added. Inside Pro feature `pos_advanced.hardware` (now "Printers and devices"), migration `0024`. Not included: card terminals, network printers. Plan: `docs/plans/hardware-extras.md`.

## Customer groups and Telegram ✅ (branch `feature-backlog`)
**Groups** (Pro feature `crm.groups`): named lists such as VIP or Wholesale, set from a profile or many at once from the list, and a filter on the list. **Telegram** (Pro feature `crm.messaging`, permission `customers.message`): each business connects its own bot from @BotFather (token kept encrypted); customers join by pressing Start on the shop's link and sharing their phone (matched to their profile or added) or on their personal link, and leave with /stop or by blocking the bot. Messages go to everyone who joined, a group or one customer, sent in batches with progress; a sale's receipt can be sent on Telegram. SMS is not included (it costs money per message). Migrations `0025`, `0026`. Plan: `docs/plans/crm-groups-telegram.md`.
