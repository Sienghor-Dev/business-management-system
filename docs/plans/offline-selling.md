# Offline selling (Advanced POS, first piece)

Goal: when the internet drops, the till keeps selling. Sales are kept on the device and sent to the
server, in order and exactly once, when the connection returns. Nothing else in the app works offline in
this first piece.

## What works offline

| | Offline | Notes |
|---|:-:|---|
| Open the till (app already loaded or installed on the device) | ✓ | The app is cached on the device (service worker). The device must have signed in online first. |
| Find products, scan barcodes, see prices and promotions | ✓ | From a copy of the catalogue saved on the device, refreshed every few minutes while online. |
| Line and order discounts, VAT, two-currency cash and change | ✓ | Same calculation code as the server (moved to the shared package), so totals match to the riel. |
| Payment by cash, card, transfer, KHQR | ✓ | Card and KHQR need their own terminal or the customer's phone; the till records the reference. |
| Choose a saved customer (search by name or phone) | ✓ | From a saved copy of the customer list. Points are earned when the sale syncs. |
| Print or show the receipt | ✓ | Marked "Offline · OFF-…" with a provisional number; the real SAL number appears after sync. |
| Pay later (credit), use loyalty points | ✗ | Both need up-to-date balances; the till says why they are unavailable. |
| Add a new customer, voids, refunds, other screens | ✗ | Need the server. |

## Syncing

* Each offline sale gets an id (the existing idempotency key) and the time it was sold. Sending the same
  sale twice can never create two sales.
* Sales are sent one at a time, oldest first, as soon as the connection returns (and on a timer while
  online). The till shows "Offline · 3 sales waiting" and "Syncing…", then a toast when done.
* The server records the sale with the time and business date **when it was sold**, not when it arrived:
  reports, the cash register and accounting use the right day.
* Limits: a sale older than 3 days, or sold in the future, is refused and kept for a manager to review.
* Only the cashier who made a sale (or a manager) sends it; a different user signing in on the same
  device does not send someone else's sales under their own name.

## When the shop's reality and the server disagree

Goods already left the shop, so a synced sale is recorded, never rejected for these reasons; instead it is
**flagged** for a manager ("Offline sales to review", with a notification):

* **Stock** went below zero (even where negative stock is normally not allowed).
* **Price changed** while offline: the till sends the unit price it charged; the sale keeps it and is
  flagged, so a tampered device cannot quietly sell cheaper.
* **Total differs**: the server recalculates the sale with the same shared calculator. If its total is
  higher than what the till charged, the difference becomes an order discount (the sale matches what the
  customer paid) and the sale is flagged with the charged total.
* **Register closed**: the register session that was open when the sale was made has closed since. The
  sale is not added to it (that would change a count already done) and is flagged. A sale made during the
  session that is still open goes into it.

A sale is refused only when it cannot be recorded at all: sold more than 3 days ago or in the future, an
inactive or missing product, a short payment, points used, or a closed accounting period. The server keeps
it as an issue (same Idempotency-Key, so resending returns the same issue), the till lets go of it, and a
manager sees it in **Offline review** with its products and payments. They re-enter it by hand if it
should count and mark it as dealt with (a note is required, audited). If the add-on has lapsed, the
server answers 402 and the till keeps the sale until it is renewed.

## Safety on the device

* The register cannot be closed, and the user is warned before signing out, while sales are waiting.
* Sales waiting on the device are shown on the till, with count and total, so nothing is silently lost.
* Sign-in sessions last 7 days; a device that stays offline longer must sign in again before syncing
  (waiting sales are kept).

## Not in this piece

Tables, item options/add-ons, receipt printers and cash drawers, offline refunds/voids, offline new
customers. Each is a separate, smaller piece afterwards (refunds, voids, new customers, pay later, points and
open-bill edits offline: docs/plans/offline-more.md).

## Tests

* Shared calculator: the till and server compute identical totals for the existing sale-calculator cases.
* API: sold-at time and business date; idempotent re-send; flags (stock, price, register); refusals
  (closed period, too old, deleted product); another user cannot send a cashier's sale.
* Browser: go offline (Playwright), sell two sales, come back online, both appear in Sales history
  marked Offline. Reloading while offline needs the service worker, which only exists in a production
  build: checked by hand.
