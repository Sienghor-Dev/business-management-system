# Restaurant extras

Backlog piece after recipes (Pro and Multi-branch, inside the existing feature `pos_advanced.tables`,
migration `0021`). Tables and open bills came first (`docs/plans/tables-open-orders.md`).

## What the restaurant gets

* **Floor plan.** Each area's tables can be laid out on a 24 × 16 grid (**Tables → Floor plan**): drag a
  table, or select it and use the arrow keys; set its size (1–8 cells each way) and shape (square or round).
  Tables not on the plan wait in a tray. The till draws placed tables where they stand, busy ones with their
  bill's total and time open; tables left off the plan follow in the usual grid. A table also has an optional
  number of seats.
* **Merge bills.** Two parties become one: **Merge with another bill** on a bill moves all its items to the
  bill chosen, which keeps its table or name. The same dish (product, options, note, same kind of discount)
  becomes one line. What the kitchen already had of either bill stays sent.
* **Split evenly.** At payment, **Split evenly** asks for the number of guests (2–20) and takes the bill guest
  by guest: each pays their share (the rest divided by the guests left, in cash steps; the last guest pays what
  is left) by cash, card, transfer or KHQR. The sale is completed once, with every payment (one per method and
  currency). Leaving the payment midway asks first: nothing is saved until the last guest pays.
* **Service charge.** A percentage (**Tables → Service charge & tips**) added to bills kept on a table or a
  name, or to every sale. It is its own sale line ("Service charge"), taxed with the business's default sales
  tax like any line, so receipts, refunds, reports and postings need nothing new; it is sales revenue.
* **Tips.** When switched on, the cashier types a tip at payment. It is paid on top of the total and owed to
  staff.

## Rules

* Service charge base: the total of the items when prices include VAT, otherwise their net amount (after
  discounts and points). Rounded to the currency's decimals.
* Bills get it by rule (scope "bills": any sale paying an open bill, whole or in part; scope "all": every
  online sale). Taking it off a sale where the rule applies needs `sales.discount`; anyone may add it to a
  counter sale (`serviceCharge: true` on quote and checkout). Offline sales have none unless the till sent it.
* The service charge line uses a hidden system product per business (`products.system_key = 'service_charge'`,
  a service, not sold at the till, not listed). Sending it as an item is refused.
* Tips (`tip` on checkout, `sales.tip_amount`): need the feature and **Take tips at the till**. Payment must
  cover total + tip; `amountPaid` stays the sale total. Refused on a sale paid later (credit). Refunds never pay
  a tip back. Posting: cash/bank Dr total + tip, sales revenue and VAT as before, **2410 Tips owed to staff**
  Cr tip (mapping `tips_payable`; migration adds the account to existing charts). The Cashiers report shows
  tips per cashier.
* Merge (`POST /open-orders/:id/merge` with both versions): both bills open, same store, locked in id order;
  the source becomes `merged` (with `merged_into_id`), its table free. A device still showing the merged bill
  is told it was merged.
* Layout (`PUT /tables/layout`, `tables.manage`): tables of one area may not overlap nor go past the edge;
  moving a table to another area takes it off the plan.
* Settings (`serviceChargePercent`, `serviceChargeScope`, `tipsEnabled` on organization settings) need the
  feature and `tables.manage`.

## Not done

* Splitting by seat, or a different number of items per guest (pay part by item covers that).
* Tip pooling or paying tips out through payroll: the liability is cleared with a journal or an expense.
