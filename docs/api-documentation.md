# API conventions

Base path: `/api/v1`. JSON in and out. Same origin as the web app.

## Authentication & tenancy

* Session cookie issued by Better Auth (`/api/v1/auth/sign-in/email`, `/sign-out`, `/get-session`). `HttpOnly`, `SameSite=Lax`, `Secure` in production.
* Business endpoints require header `X-Organization-Id: <uuid>`; membership is verified on every request.
* State-changing requests from browsers must come from `APP_URL` (Origin / Sec-Fetch-Site check).

## Responses

```json
{ "data": { … } }                                   // single resource
{ "data": [ … ], "meta": { "page": 1, "pageSize": 25, "total": 140, "totalPages": 6 } }
{ "error": { "code": "INSUFFICIENT_STOCK", "message": "…", "details": { … }, "requestId": "…" } }
```

| Status | Code(s) | When |
|---|---|---|
| 401 | `UNAUTHENTICATED` | no/expired session |
| 402 | `FEATURE_LOCKED`, `FEATURE_READ_ONLY` | not entitled / subscription lapsed |
| 403 | `FORBIDDEN` | missing permission, wrong tenant, password change required (`details.reason`) |
| 404 | `NOT_FOUND` | not found **in this tenant** |
| 409 | `CONFLICT` | uniqueness, already voided, concurrent change (retry) |
| 422 | `VALIDATION_ERROR` (with `details: [{path, message}]`), `BUSINESS_RULE_VIOLATION`, `INSUFFICIENT_STOCK`, `PERIOD_CLOSED`, `UNBALANCED_JOURNAL` | |
| 429 | `RATE_LIMITED` | Cloudflare rate limiting binding |

## Lists

`?page=&pageSize=(≤200)&search=&sort=&order=asc|desc` plus resource filters (`from`, `to` as `YYYY-MM-DD` business dates, `status`, `categoryId`, …). Reports accept `format=csv` for a CSV download of the same rows (formula-injection safe).

## Numbers

Money and quantities are **strings** (`"2500.0000"`, `"3.000000"`) to preserve exact decimals. Requests accept strings or numbers; responses always return strings.

## Idempotency

`POST /sales` accepts `Idempotency-Key`; a retry with the same key returns the original sale (HTTP 200) instead of selling twice. Journal postings are idempotent per source event.

## Endpoint map (Phases 2–3)

| Area | Endpoints |
|---|---|
| Identity | `POST /registration`, `POST /organizations`, `GET /me`, `GET /me/context`, `PATCH /me/preferences`, `POST /me/password` |
| Organization | `GET/PATCH /organization`, `POST /organization/onboarding`, `PATCH /organization/settings`, `PUT /organization/theme`, `GET/POST /locations`, `PATCH /locations/:id`, `GET/POST /exchange-rates`, `GET /exchange-rates/current`, `DELETE /exchange-rates/:id` |
| Users & roles | `GET /permissions`, `GET/POST /users`, `PATCH /users/:id`, `POST /users/:id/{activate,deactivate,reset-password}`, `GET /users/:id/activity`, `GET/POST /roles`, `PUT/DELETE /roles/:id` |
| Subscription | `GET /subscription`, `POST /subscription/trials`, `POST /subscription/requests` |
| Catalog | `GET/POST /categories`, `PATCH /categories/:id`, `GET/POST /units`, `PATCH /units/:id`, `GET/POST /products`, `GET/PATCH /products/:id`, `POST /products/:id/{variants,activate,deactivate}`, `POST /products/import`, `GET /products/export` |
| Inventory | `GET /stock/summary`, `GET /stock/movements`, `POST /stock/operations`, `GET /stock/operations/:id`, `GET/POST /stock/counts`, `GET /stock/counts/:id`, `PUT /stock/counts/:id/lines`, `POST /stock/counts/:id/{complete,cancel}`, `GET/POST /stock/transfers` |
| Sales | `GET /sales`, `GET /sales/today`, `POST /sales/quote`, `POST /sales`, `GET /sales/:id`, `GET /sales/:id/receipt`, `POST /sales/:id/void`, `POST /sales/:id/refunds` |
| Reports | `GET /reports/sales/{summary,products,cashiers,payments}`, `GET /reports/inventory/{current,movements}`, `GET /reports/{products,categories}` |
| Dashboard | `GET /dashboard`, `GET /notifications`, `POST /notifications/:id/read`, `POST /notifications/read-all` |
| Audit | `GET /audit-logs` |
| Platform (platform admins only) | `GET /platform/organizations`, `GET /platform/organizations/:id`, `POST /platform/organizations/:id/{status,subscriptions}`, `PATCH /platform/organizations/:id/subscriptions/:sid`, `PUT/DELETE /platform/organizations/:id/overrides…`, `GET/POST /platform/plans`, `PUT /platform/plans/:code`, `GET /platform/modules`, `PATCH /platform/modules/:code`, `GET /platform/requests`, `POST /platform/requests/:id/resolve` |

Request bodies are defined once in `packages/contracts/src/schemas/*` (Zod) and used by both the API and the web forms.

## OpenAPI

`GET /api/v1/openapi.json` (public) serves an OpenAPI 3.1 document generated at runtime from the
registered Hono routes (`apps/api/src/shared/openapi.ts`):

* request bodies, query and path parameters come from the same Zod schemas the `validate()` middleware enforces (Zod 4 `toJSONSchema`, input shape);
* every operation lists the permissions it needs (`x-permissions`) and the package features it is gated by (`x-features`); 402 = feature not in plan, 403 = missing permission;
* tenant routes declare the `X-Organization-Id` header; authentication is the Better Auth session cookie.

* response bodies: per-operation JSON Schemas inferred from real responses recorded while the API test suite runs (`src/shared/openapi-responses.generated.json`, schemas only — no data). Money, quantities and rates are `{ type: string, format: decimal }`. Regenerate after changing a response shape: `pnpm --filter @bms/api openapi:responses`.

Because requests and permissions are derived from the running router and responses from real calls, the document tracks the implementation; `test/openapi.test.ts` asserts every tenant mutation is permission-guarded and that more than 95% of operations have specific response schemas. Load it into any OpenAPI viewer (Swagger UI, Scalar, Postman).

## Exports (CSV and PDF)

Add `format=csv` or `format=pdf` to report endpoints: `/finance/reports/*`, `/finance/trial-balance` (PDF), `/payroll/summary` (PDF) and `/payroll/runs/:id/payslips/:payslipId?format=pdf`. PDFs are A4 with the business letterhead, page numbers and a disclaimer (statements are not audited, tax summaries are not GDT filings). Text is shaped with fontkit, so Khmer names print correctly.

## Partial updates

PATCH endpoints change only the fields sent; omitted fields keep their current value.

## Attachments

`POST /api/v1/finance/cash-transactions` accepts `transactionType` `receipt`, `payment`, `transfer`, `deposit` (cash → bank) and `withdrawal` (bank → cash).

`POST /api/v1/attachments?entityType=expense|purchase|journal_entry&entityId=…` with multipart field `file`
(PDF, PNG, JPEG, WebP, HEIC or CSV; ≤ 10 MB). Files are stored privately in R2 under
`<organizationId>/<entityType>/<entityId>/<id>`; access re-checks the parent document's permission and entitlement.
Downloads (`GET /attachments/:id/download`) are served with a sandboxing `Content-Security-Policy`.
Files on approved/posted documents are retained and cannot be removed.

## Email

`POST /api/auth/request-password-reset` and `POST /api/auth/reset-password` (Better Auth). Links are single-use,
expire in 1 hour and sign the user out everywhere. Creating a user without `temporaryPassword` emails an
invitation instead (only when email delivery is configured — `GET /me/context` → `capabilities.email`).

## Phase 8 endpoints

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/finance/tax/income-tax` | `tax.view` | Income-tax profile, rules, exemptions, prepayments, settlements, credit reconciliation |
| PUT | `/finance/tax/income-tax/profile` | `tax.manage` | Regime, prepayment enablement (from month), QIP, minimum-tax subjectivity |
| POST | `/finance/tax/income-tax/rules` | `tax.manage` | New rule version (forward-only) |
| POST | `/finance/tax/income-tax/exemptions` | `tax.manage` | QIP tax holiday or statutory exemption |
| POST | `/finance/tax/income-tax/prepayments` | `tax.manage` | Calculate a month `{ month: "YYYY-MM" }` |
| POST | `/finance/tax/income-tax/prepayments/:id/record` | `tax.manage` | Recalculate and post the liability |
| POST | `/finance/tax/income-tax/prepayments/:id/payment` | `tax.manage` | Pay from a cash/bank account |
| POST | `/finance/tax/income-tax/settlements` | `tax.manage` | Annual settlement `{ taxYear, taxOnIncome }` |
| POST | `/finance/tax/contributions/:code/versions` | `tax.manage` | New NSSF scheme version (forward-only) |
| POST | `/finance/tax/contributions/:id/verification` | `tax.manage` | Record adviser verification |
| GET | `/finance/reports/receivables-aging`, `/payables-aging` | as before | New `allocation=fifo|explicit` query parameter |
| PATCH | `/finance/settings` | as before | New `selfApprovalPolicy`, `expenseSecondApprovalThreshold` |
| POST | `/platform/monitoring/test-error` | super admin | Controlled exception for monitoring verification |
| GET | `/health` | public | Now also returns `environment`, `release`, `monitoring` |

All are in the generated OpenAPI document (`/api/v1/openapi.json`) with request and response schemas.

