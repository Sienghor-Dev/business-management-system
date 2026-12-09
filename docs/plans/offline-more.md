# More offline (Pro)

Status: built on branch `feature-backlog`. Inside the Pro feature `pos_advanced.offline`; no new plan or add-on.

Offline selling (docs/plans/offline-selling.md) kept the till selling without internet but refused a few
things. This piece lets the till do them too, under the same rule: **what happened in the shop is recorded;
anything the server sees differently is flagged for a manager, never silently changed or lost.**

## What works offline now

| Offline | How it is recorded when the connection returns |
| --- | --- |
| **New customer** (name + phone) | The device gives them an id. Their first sale brings `newCustomer`; the server adds them under that id (audited "added at the till while offline"), or links the sale to the customer who already has the phone number (digits compared, as everywhere). Needs `customers.create` or `customers.manage`. Online, customers are still added first (a `newCustomer` on an online sale is refused). |
| **Pay later** | Allowed for a chosen customer (including a new one) when the business has Receivables. The sale adds to their balance when it arrives. |
| **Loyalty points** | The snapshot carries the loyalty rules; the device prices points with the same shared helpers as the server, from the saved balance less points this till already used on sales still waiting. If the customer no longer has them on arrival (used elsewhere meanwhile), the sale uses what they have, the rest is covered so the total stays what the customer paid, and the sale is flagged **points_short** (plus `total_differs`). |
| **Void a sale still waiting on the device** | The waiting sale is marked voided (`offline.voided = { reason, at }`). It is recorded and then voided as of that moment (stock back, promotion units back). Without the void permission, or if it cannot be voided, it stays and is flagged **void_failed**. |
| **Void a sale already recorded (today, this till)** | `POST /sales/:id/void` with `offline: { at }`, sent in order after the sales. Same rules as online, with "today" judged at the moment of the void; sending it again is harmless. |
| **Refund from a sale already recorded (today, this till)** | `POST /sales/:id/refunds` with `offline: { at }` and the till's `Idempotency-Key`: recorded once, dated when it happened (`refunded_offline_at`, business date of that day); cash paid out goes to the register open then, if still open. |
| **Open bill being served** | Edits keep working; the bill says "Offline · saved when the connection returns" and saves on reconnect. If another device saved the bill meanwhile, this till's changes are put **on top** of the bill as it is now (per dish: what this till added or took off since its last save), instead of being thrown away. Paying a bill, opening another or the kitchen still need the connection. |

Voids and refunds are done from **Sales on this device** (on the till's offline banner): sales waiting to be
sent, and the sales this till completed online today (kept on the device for this). A void or refund the
server will not take when it arrives (for example the sale was refunded elsewhere meanwhile) leaves the
device with a "needs a manager" message to the cashier: money was handed back that the books do not show.

## Not in this piece

* Refunding a sale still waiting on the device: void it instead (it has no sale lines on the server yet).
* Voids and refunds of sales made on other tills or other days while offline (the device only knows its own).
* Opening, paying or cancelling bills offline.
* Customers added offline survive a page reload only once their sale is sent (the device's list is in memory).

## Data

Migration `0023`: `sale_refunds.idempotency_key` (unique per business when set) and
`sale_refunds.refunded_offline_at`. Offline flags `points_short` and `void_failed` join the existing ones.

## Tests

* API `test/offline-more.test.ts`: new customer once / matched by phone / refused online; pay later offline;
  points from the snapshot, then short and flagged; voided before sending (and re-sent; flagged without
  permission); void of a recorded sale as of the offline time, idempotent, too old refused; refund once per key.
* Web unit: offline points pricing (`offline/price.test.ts`); bill rebase (`tables/rebase.test.ts`).
* e2e `e2e/offline-more.spec.ts`: new customer on credit, void a waiting sale, refund a recorded one, all synced.
  `e2e/tables-open-orders.spec.ts` now expects a stale edit to be merged onto the newer bill.
