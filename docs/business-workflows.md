# Business workflows

## Registration → first sale (Free)
1. Register (name, email, password, business name) → account + business + owner membership + default roles + "Main Store" + units + **Free** subscription, in one transaction.
2. Onboarding: legal details, base currency, timezone, first location name.
3. Create categories and products (or import CSV). Optional initial stock is recorded as an *opening* stock operation.
4. Receive stock (stock operation *receipt*) → movement ledger + balance.
5. POS: scan/search → cart → quote (server-side totals) → payment → sale + lines + payments + stock deductions in **one transaction** → receipt.
6. Dashboard and reports reflect the sale immediately.

## Stock control
* **Operations** (opening, receipt, issue, damage, loss, adjustment ±): header document `STK-…` with reason, reference, user, timestamp; one immutable movement per line.
* **Counts:** start (snapshot expected) → record counted quantities (staff) → complete (approver) → variance movements `count_adjustment` against stock at completion → audit.
* **Transfers:** `TRF-…` moves stock out of the source at its average cost and into the destination at the same cost.
* **Low stock:** when a balance crosses its minimum, a notification is raised (one unread per product).

## Sales corrections
* **Void** (same day, no refunds yet, no customer payments recorded against it, `sales.void`): sale marked voided with reason; every line restocked at its original cost; reported separately; never deleted. A credit sale the customer has started paying must be refunded instead.
* **Refund** (`sales.refund`): choose quantities per line, refund method, restock or not, reason → `RFD-…`; amount and VAT pro-rated per line (net = amount − VAT, so the journal always balances), the last refund of a line taking the exact remainder of what earlier refunds took; reported on the refund's business day. On a credit sale the refund first reduces the balance due (credit note); only the rest is paid out, never more than the customer paid.

## Users & access
Owner/admin creates users with roles → temporary password → first sign-in forces a password change → permissions apply immediately; deactivation blocks access on the next request.

## Subscription
Free business → marketplace → start trial or request activation → platform admin assigns/activates → entitlements change instantly (module roles installed) → on lapse, module becomes read-only for people; data preserved, and the ledger keeps recording sales, refunds, voids and stock changes so the books are complete on reactivation.

## Finance (Phase 4) — see accounting-rules.md
Purchase → receive → pay; expense → approve → pay; cash register open → sell → pay-in/out → close & count → approve variance; opening balances → periods → close/reopen; payroll draft → calculate → approve (accrual) → pay.
