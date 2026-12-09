# Packages, modules and entitlements

## Concepts

* **Module** — a product area (Stock Management, Finance & Accounting, Payroll, …). Catalog lives in code (`packages/contracts/src/catalog/modules.ts`) because code implements it; seeded into `modules`.
* **Feature** — the unit of entitlement (`inventory.stock`, `finance.ledger`, `payroll.core`, …). Every permission belongs to exactly one feature.
* **Plan** — a sellable package (bundle) or add-on: a set of features + usage limits + prices + trial/grace days. Plans are **data** managed by platform administrators; seeds only provide starting values.
* **Subscription** — an organization's subscription to a plan with a lifecycle status. An organization can hold several (Free base + Finance add-on + Multi-location add-on).
* **Override** — a per-organization grant or revoke of a single feature (support, extended trials), optionally expiring.

## Resolution (`subscriptions/domain/entitlements.ts`)

For each feature the organization gets the strongest of:

| Source | Access |
|---|---|
| Subscription in an entitling state (`free`, `active`, `past_due`, `trial` before trial end, `grace_period` before grace end, `cancelled` before period end) | **full** |
| Subscription no longer entitling (`expired`, ended trial/grace/cancellation) | **read_only** — historical data stays viewable, new operations blocked |
| `pending` subscription | none |
| Grant override | full · Revoke override → downgrades full to read_only |
| Core features (`core.*`) | always full |

Limits (`users.max`, `products.max`, `locations.max`): highest value across entitling subscriptions; `null` = unlimited wins.

## Enforcement

* API: `requires(...permissions)` lets a request through only if the member holds one of the permissions **and** the feature that owns that same permission is entitled at the required level (GET → read, else full). Locked → HTTP 402 `FEATURE_LOCKED`; lapsed → 402 `FEATURE_READ_ONLY`; no permission → 403.
* Limits are enforced in services when creating users, products and locations.
* UI: navigation is built from the catalog + entitlements; locked items show a lock and route to an upgrade page; `FeatureGate` renders upgrade prompts or read-only notices. UX only.

## Lifecycle

```
free ──────────────────────────────────────────────▶ (base plan, never expires)
pending ─▶ trial ─▶ active ─▶ past_due ─▶ grace_period ─▶ expired
              └──────▶ expired      └─▶ cancelled (access until period end) ─▶ expired
```

* Manual transitions by platform admins are validated against an allow-list.
* Time-based transitions run in the scheduled Worker (hourly cron): ended trials expire, ended paid periods enter grace, ended grace expires.
* Every transition writes `subscription_events` (who, when, from → to, note).
* Downgrade/expiry **never deletes data**.
* Module role templates (Accountant, Payroll Officer) are installed when the module first becomes entitled — the permission system itself never changes.

## Initial matrix (seed)

Three plans (migration `0019`, rules in `docs/plans/three-plans.md`): **Free**, **Pro** with every feature for one branch, and **Multi-branch** with every feature and any number of branches. Every business keeps its Free subscription; a paid plan adds its features on top.

| Feature | Free | Pro (14-day trial) | Multi-branch (14-day trial) | Payroll (hidden add-on) |
|---|:-:|:-:|:-:|:-:|
| core.users / core.settings / core.audit | ✓ | (core) | (core) | (core) |
| inventory.products / stock / counts / transfers | ✓ | | | |
| sales.pos / sales.refunds | ✓ | | | |
| reports.basic | ✓ | | | |
| crm.customers (profiles, purchase history, CSV import/export, customer at the till) | ✓ | | | |
| pos_advanced.offline (sell without internet; sales sync later; voids, refunds, new customers, pay later and points offline) | | ✓ | ✓ | |
| pos_advanced.options (item options such as size and toppings, a note per item, options report, promotions on options, tax by option) | | ✓ | ✓ | |
| pos_advanced.tables (tables by area and on a floor plan, open bills shared across devices, pay a bill whole, by item or split evenly, merge bills, service charge and tips) | | ✓ | ✓ | |
| pos_advanced.hardware (USB receipt printer, cash drawer, kitchen tickets or kitchen screen, customer screen, labels, scale) | | ✓ | ✓ | |
| pos_advanced.recipes (recipes and option ingredients; selling uses up ingredients) | | ✓ | ✓ | |
| crm.loyalty (points earned and spent at the till) | | ✓ | ✓ | |
| crm.groups (customer groups: VIP, Wholesale…; filter and message by group) | | ✓ | ✓ | |
| crm.messaging (Telegram: the business's own bot, messages to all, a group or one customer, receipts) | | ✓ | ✓ | |
| finance.purchasing / costing / expenses / ledger / cash_bank / cash_closing / closing / receivables / reports | | ✓ | ✓ | |
| tax.engine / tax.reports | | ✓ | ✓ | |
| payroll.core | | ✓ | ✓ | ✓ |
| multi_location.locations | | | ✓ | |
| Limits | 5 users · 2,000 products · 1 location | 20 users · unlimited products · 1 location | unlimited users, products and locations | — |
| Price (USD) | 0 | 9/month · 90/year | 19/month · 190/year | 12/month |
| Price (KHR) | 0 | 36,000/month · 360,000/year | 76,000/month · 760,000/year | 48,000/month |

Prices are starting values for platform admins to change. Yearly is ten months' price ("2 months free"). Riel prices (migration `0018`) are set at ៛4,000 per dollar and rounded for KHQR; they are prices of their own and do not follow the exchange rate.

From `0017` to `0019` the paid features were sold as Pro ($9, till features and loyalty), Business ($25, Pro plus finance, tax and payroll) and a Multi-branch add-on ($12). `0019` folded Business into Pro and made Multi-branch the top plan. Before `0017` the paid features were sold as separate add-ons: Finance & Accounting ($29), Advanced POS ($12), CRM & Loyalty ($9) and Multi-warehouse & Branches ($15). `0017` moved their live subscriptions into Business and Pro, then archived those plans; history stays on them. The paragraphs below describe how each feature arrived. Where they say "add-on", today that means Pro (and Multi-branch, which includes it).

Customers are split between two packages: profiles are **CRM** (`crm.customers`, Free), selling on credit and receiving payments stay in **Finance** (`finance.receivables`: the Pay later method, `/finance/customers*`, `/finance/customer-payments`, aging). Migration `0012` moved `customers.view`/`customers.manage` to `crm.customers`, added `customers.create` (cashiers add customers at the till) and `loyalty.manage`, and granted them to existing roles. Rules and open questions: `docs/plans/crm-customers.md`.

Offline selling is the first piece of **Advanced POS** (`pos_advanced.offline`). Migration `0013` makes the module available, adds the feature and `sales.offline_review` (granted to Admin and Manager roles). Rules: `docs/plans/offline-selling.md`.

Item options are the second piece (`pos_advanced.options`). Migration `0014` adds the feature to the existing Advanced POS plan (so businesses already on it get them) and `options.manage` (Admin and Manager roles). Without the feature, products sell at their own price and sales cannot carry options or item notes. Rules: `docs/plans/item-options.md`.

Tables and open bills are the third piece (`pos_advanced.tables`). Migration `0015` adds the feature to the existing Advanced POS plan and `tables.manage` (Admin and Manager roles). Anyone who can sell (`sales.create`) opens, adds to, moves, pays and cancels bills. When the add-on ends, bills already open can still be listed, paid (items at their own price, without options) and cancelled; new bills cannot be opened or changed. Rules: `docs/plans/tables-open-orders.md`.

Printers and cash drawer are the fourth piece (`pos_advanced.hardware`). Migration `0016` adds the feature to the existing Advanced POS plan, `drawer.open` (Cashier, Manager, Admin: open the drawer without a sale, logged with a reason) and `printers.manage` (Manager, Admin: kitchen and bar stations). Anyone who can sell sends bills to the kitchen and sees today's tickets. When the add-on ends the till prints with the print dialog again, no tickets are made, and the drawer cannot be opened without a sale. Rules: `docs/plans/printers-drawers.md`. Migration `0024` adds the kitchen screen (`kitchen.display`: Cashier, Manager, Admin), customer screen, labels and scale to the same feature (`docs/plans/hardware-extras.md`).

Promotions on options and tax by option are part of `pos_advanced.options` (migration `0022`). Rules: `docs/plans/option-extras.md`.

Restaurant extras (floor plan, merging bills, split evenly, service charge, tips) are part of `pos_advanced.tables` (migration `0021` updates its description; no new feature). Rules: `docs/plans/restaurant-extras.md`.

Customer groups and Telegram messages (migrations `0025`, `0026`): **groups** are `crm.groups` in Pro and Multi-branch (the owner's CRM decision: profiles free, loyalty and groups paid; changing them needs `customers.manage`). **Telegram** is `crm.messaging` in Pro and Multi-branch, with the permission `customers.message` (Manager, Admin). When the plan ends the bot stays connected and customers stay linked, but nothing can be sent. Rules: `docs/plans/crm-groups-telegram.md`.

Recipes and ingredients (`pos_advanced.recipes`) came after the three plans: migration `0020` adds the feature to Pro and Multi-branch and `recipes.manage` (Manager, Admin). Recipes keep working when the plan ends (sales still use up ingredients, so stock stays right); only changing them needs the feature. Rules: `docs/plans/recipes.md`.

## Activation at registration and on plan changes (Phase 8)

* Every new business gets the default (free) plan inside the registration transaction, through the onboarding orchestrator's `PlanProvisioning` port (`subscriptions/application/subscription-service.ts → activateDefaultPlan`). If no default plan is configured, registration of the business fails and nothing is left behind.
* When a plan is assigned, trialled, renewed or changes status, subscriptions recomputes the entitlement snapshot in the same transaction and calls the `EntitlementChangeHandler` port; the composition root wires it to access control's `installModuleRoleTemplates` (e.g. the Accountant role appears when Finance becomes available). Subscriptions does not import access control.
* Activation and expiry take effect on the very next request (entitlements are read per request, never cached — Hyperdrive caching is disabled); `scripts/staging-verification.ts` checks this on a deployed environment.

## Billing provider

`subscriptions.provider = 'manual'` today: businesses start trials themselves or send activation requests; platform admins activate after payment. A provider integration will implement webhooks that call the same `SubscriptionService` transitions — no provider is assumed until requirements are confirmed.
