# Product requirements

## Vision

A modular, subscription-based business management platform for small and medium businesses (Cambodia first). Every business starts with a genuinely useful **free** Stock Management package and adds paid modules — first **Finance & Accounting** (with Tax and Payroll) — without ever migrating data or switching applications.

## Personas

| Persona | Needs |
|---|---|
| Business owner | Set up quickly, see today's numbers, control who can do what, upgrade when ready. |
| Manager | Run daily operations: products, stock, approvals, reports. |
| Cashier | Fast, error-proof checkout; receipts; own cash drawer. |
| Inventory staff | Receive, issue and count stock; never silently change quantities. |
| Accountant (paid) | Correct double-entry books, tax, closing, statements. |
| Platform operator | Manage plans, prices, entitlements and tenant subscriptions without deploys. |

## Scope by package

**Free — Stock Management:** dashboard; products (variants, CSV import/export, barcode, min stock, tracking toggle); parent/child categories; units; inventory operations (opening, receipt, issue, adjustment, damage, loss) with reasons and references; stock counts; transfers; full movement history; low-stock alerts; POS with discounts (permissioned), mixed KHR/USD cash, card/transfer/KHQR tenders, receipts; same-day voids; partial refunds with optional restock; sales history; users, roles and action-level permissions; operational reports with CSV export; audit log; branding/theme.

**Finance & Accounting (paid):** suppliers; purchases with landed costs, partial receipts, returns and payments; moving-average costing and inventory valuation; expenses with approval, partial payments, recurring templates and attachments; cash & bank accounts, transfers, reconciliation; chart of accounts, journals, ledger, trial balance; automatic posting engine; opening balances; daily cash closing; period closing/reopening; financial statements and operational financial reports; customers and receivables.

**Tax (bundled with Finance):** business tax profile (class, regime, QIP); versioned VAT codes and rates; withholding rules; tax summaries and VAT return bases; monthly prepayment of tax on income (opt-in, configurable, with exemptions and tax holidays) and the annual tax-on-income settlement with carried-forward credits and minimum-tax interaction (Phase 8 — pending adviser verification). **Payroll (bundled, separately entitled):** employee payroll profiles, effective-dated compensation, components, advances/loans, Cambodian salary tax, NSSF, approval workflow, payslips, payment and accounting.

**Approvals (Finance):** configurable self-approval policy and second-approval threshold for expenses; AR/AP aging with FIFO (default) or explicit allocation.

**Platform:** plan/module/price/limit management, subscription lifecycle and history, trials, overrides, activation requests, tenant suspension.

## Non-functional requirements

Multi-tenant isolation on every query; exact decimal money; atomic stock and accounting transactions; immutable financial history; WCAG AA contrast; keyboard-accessible components; responsive down to phones (POS stacks vertically); runs on Cloudflare Workers + Neon via Hyperdrive.

## Assumptions (documented instead of blocking)

1. **Selling currency** = organization base currency (KHR default, USD optional at onboarding). Foreign cash is accepted at the POS at a stored or entered rate; change is given in base currency.
2. **Base currency is fixed** after the first sale.
3. **Staff onboarding without email:** no email provider is configured, so admins create staff with a temporary password that must be changed at first sign-in. An existing account (same email) joins without a password reset. Admins cannot reset passwords of users who also belong to another business.
4. **Voids** are allowed only on the sale's business day and only before any refund; later corrections are refunds.
5. **Stock count variance** is measured against stock at completion (not at start), so sales during a count are not double-counted.
6. **Variants** are separate SKUs grouped under a non-sellable parent; a product with stock history cannot become a parent.
7. **Negative stock** is prevented by default; a user with `stock.settings` can allow it per business (audited).
8. **Cash register sessions** are optional: sales link to the cashier's open session when the cash-closing feature is active.
9. **Payroll is bundled** in the Finance plan initially but entitled by its own feature (`payroll.core`), and also exists as a hidden standalone plan.
10. **Billing** is manual (platform admins activate subscriptions) until a payment provider is chosen; self-service trials are allowed once per plan.
11. **Tax values** are seeded starting configurations with legal references; the product makes no GDT-compliance or e-filing claim.
12. **Seed prices** are placeholders.
