# Database design

Schema source of truth: `packages/database/src/schema/*.ts` (Drizzle, `snake_case` columns). Migrations in `packages/database/migrations` (generated + hand-written integrity triggers in `0001_integrity_triggers.sql`).

## Conventions

* Every tenant-owned table has `organization_id uuid NOT NULL` → `organizations` and indexes leading with it.
* UUID primary keys (`gen_random_uuid()`), except Better Auth tables (text ids).
* `timestamptz` in UTC; business dates (`date`) are computed in the organization timezone (default `Asia/Phnom_Penh`).
* Exact numerics only (see architecture). Currencies are always explicit columns.
* Historical/financial rows are never physically deleted; status changes, reversals and voids are used instead.

## Entity overview

```mermaid
erDiagram
  organizations ||--o{ organization_members : has
  user ||--o{ organization_members : joins
  organization_members }o--o{ roles : member_roles
  roles }o--o{ permissions : role_permissions
  organizations ||--o{ subscriptions : has
  plans ||--o{ subscriptions : of
  plans }o--o{ features : plan_features
  modules ||--o{ features : groups
  plans ||--o{ plan_limits : limits
  plans ||--o{ plan_prices : prices
  organizations ||--o{ organization_feature_overrides : overrides

  organizations ||--o{ locations : has
  organizations ||--o{ categories : has
  categories ||--o{ categories : parent
  organizations ||--o{ products : has
  products ||--o{ products : variants
  products ||--o{ inventory_balances : "per location"
  products ||--o{ inventory_movements : ledger
  stock_operations ||--o{ inventory_movements : references
  stock_counts ||--o{ stock_count_lines : lines
  stock_transfers ||--o{ stock_transfer_lines : lines

  sales ||--o{ sale_lines : lines
  sales ||--o{ sale_payments : payments
  sales ||--o{ sale_refunds : refunds
  sale_refunds ||--o{ sale_refund_lines : lines

  accounts ||--o{ accounts : parent
  journal_entries ||--o{ journal_lines : lines
  accounts ||--o{ journal_lines : posts
  accounting_periods ||--o{ accounting_period_events : audit
  cash_accounts }o--|| accounts : ledger
  suppliers ||--o{ purchases : bills
  purchases ||--o{ purchase_lines : lines
  purchases ||--o{ purchase_receipts : receipts
  purchases ||--o{ purchase_returns : returns
  expense_categories ||--o{ expenses : classifies
  tax_codes ||--o{ tax_rates : history
  salary_tax_schemes ||--o{ salary_tax_brackets : brackets
  employees ||--o{ employee_compensations : history
  payroll_runs ||--o{ payslips : payslips
  payslips ||--o{ payslip_items : items
```

## Table groups

| Group | Tables |
|---|---|
| Identity (Better Auth) | `user`, `session`, `account`, `verification`, `platform_admins` |
| Tenancy | `organizations`, `organization_settings`, `organization_members`, `locations`, `document_sequences`, `idempotency_keys`, `notifications`, `audit_logs`, `attachments` |
| Access control | `permissions` (catalog mirror), `roles`, `role_permissions`, `member_roles` |
| Subscriptions | `modules`, `features`, `plans`, `plan_prices`, `plan_features`, `plan_limits`, `subscriptions`, `subscription_events`, `organization_feature_overrides`, `subscription_requests` |
| Catalog & inventory | `units`, `categories`, `products`, `inventory_balances`, `inventory_movements`, `stock_operations`, `stock_counts`, `stock_count_lines`, `stock_transfers`, `stock_transfer_lines` |
| Sales | `sales`, `sale_lines`, `sale_payments`, `sale_refunds`, `sale_refund_lines` |
| Finance | `finance_settings`, `accounts`, `account_mappings`, `accounting_periods`, `accounting_period_events`, `journal_entries`, `journal_lines`, `exchange_rates`, `cash_accounts`, `cash_transactions`, `bank_reconciliations`, `reconciled_lines`, `cash_sessions`, `cash_session_movements`, `customers`, `customer_payments`, `suppliers`, `purchases`, `purchase_lines`, `purchase_additional_costs`, `purchase_receipts`, `purchase_receipt_lines`, `purchase_returns`, `purchase_return_lines`, `expense_categories`, `recurring_expenses`, `expenses`, `bill_payments`, `opening_balance_batches`, `opening_balance_lines`, `opening_balance_inventory` |
| Tax | `tax_profiles`, `tax_codes`, `tax_rates`, `withholding_tax_rules`, `salary_tax_schemes`, `salary_tax_brackets`, `contribution_schemes` |
| Payroll | `employees`, `employee_compensations`, `pay_components`, `employee_recurring_components`, `employee_loans`, `payroll_runs`, `payslips`, `payslip_items`, `payroll_inputs` |

## Integrity triggers (migration 0001)

| Trigger | Guarantee |
|---|---|
| `inventory_movements_append_only`, `audit_logs_append_only` | No UPDATE/DELETE ever. |
| `sales_no_delete`, `sale_refunds_no_delete` | Completed sales and refunds are never deleted (void/refund instead). |
| `journal_entries_guard` | Posting requires ≥2 lines, Σdebit = Σcredit > 0, totals match lines, date not in a closed period. Posted entries are immutable except linking `reversed_by_id` once; cannot be deleted. |
| `journal_lines_guard` | Lines of posted entries are immutable; lines must hit a postable account of the same organization. |
| `inventory_*_tenant` | Product and location must belong to the movement's organization. |

## Migrations & seeds

* `pnpm db:generate` (drizzle-kit) for schema changes; hand-written SQL via `drizzle-kit generate --custom`.
* Strategy for destructive changes: expand → backfill → switch reads → contract, each step a separate migration and deploy. Never drop columns holding financial history.
* `pnpm db:seed` is idempotent: catalog (modules, features, permissions) is upserted from code; plans are inserted only if missing so admin edits are never overwritten.

## Backups

Neon provides point-in-time restore (retention depends on plan); production should enable the longest retention available and take a nightly logical dump (`pg_dump --format=custom`) to object storage (R2) with 7-year lifecycle for accounting records. See `deployment-guide.md`.
