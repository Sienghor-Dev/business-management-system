# Deployment verification run mx29npyr-i5gudp

* Target: http://localhost:8787
* Time: 2026-11-29T20:03:03.790Z
* Result: **NOT VERIFIED** (11/12 passed)

| # | Check | Result | Evidence | ms |
|---|---|---|---|---|
| 1 | Database connectivity (through Worker → Hyperdrive → Neon) | ✅ PASS | health ok (release unset); registration wrote business 15bd7ac8-a29a-4fe6-a943-e5f59d8710c4 | 74 |
| 2 | Migrations (schema serves Phase 8 endpoints) | ✅ PASS | income_tax_rules and NSSF phase-2 present (migration 0006); applied-migration list checked by verify-deployment.ts | 95 |
| 3 | Authentication and session | ✅ PASS | sign-in, wrong password rejected, session honoured, sign-out takes effect on the next request | 110 |
| 4 | Tenant isolation | ✅ PASS | foreign id → 404; foreign header → 403 | 83 |
| 5 | Product and stock workflows | ✅ PASS | create with opening stock 10, receipt +5 → 15 read back immediately | 58 |
| 6 | Sales and refunds | ✅ PASS | sale SAL-000001 15,000; refund of 1 unit recorded | 63 |
| 7 | Read-after-write consistency (authoritative reads) | ✅ PASS | 5 consecutive reads = 13; sale → stock 13→12 on the very next request; sale listed immediately | 115 |
| 8 | Accounting postings | ✅ PASS | trial balance balanced; sales revenue 20000.0000 | 12 |
| 9 | Payroll calculations | ✅ PASS | Oct 2027 payroll uses the 4% + 4% pension version, capped at KHR 1,500,000 | 61 |
| 10 | Subscription activation and expiration | ✅ PASS | trial active immediately; expired by platform admin → next Finance write 402 | 87 |
| 11 | Hyperdrive: no stale authorization reads | ✅ PASS | deactivated member refused on the next request (21 ms); configuration check in verify-deployment.ts | 197 |
| 12 | Error monitoring: controlled exception received and redacted | ⏸ NOT RUN | SENTRY_AUTH_TOKEN / SENTRY_ORG / SENTRY_PROJECT not provided | 0 |
