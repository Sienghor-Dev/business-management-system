# Tables and open orders (Advanced POS, third piece)

Goal: a café or restaurant keeps a bill open while the customer is there. Staff add items as they are
ordered, from any device, and the customer pays at the end. A bill can belong to a table ("Table 4") or
simply carry a name ("Takeaway – Dara", "Grab #1823").

Today every sale is paid the moment it is rung up. The till has no way to keep a bill open.

## Decisions (2026-12-08)

* **Table setup:** a simple list of tables grouped by area (Inside, Terrace…), shown as tiles at the till.
  A drawn floor plan can come later.
* **Paying part of a bill:** by item. Each person pays for what they had, and the rest stays open.
  Splitting one amount evenly can come later.
* **Stock:** taken when the bill is paid, as with any sale. An open bill does not hold stock.
* **Offline:** open orders need the internet, because several devices share them. Offline selling keeps
  working for pay-now sales.

## Packaging

Part of the paid Advanced POS add-on (new feature `pos_advanced.tables`), like offline selling and item
options. The add-on's description already says "tables next". Without the add-on the till works as today:
sell and pay at once.

If the add-on ends while bills are open, those bills can still be paid or cancelled, so no customer is left
with a bill that cannot be settled. New bills cannot be opened.

## Setting up

* **Tables** belong to a location (store), and each has:
  * a name ("4", "T4", "Bar 2");
  * an area ("Inside", "Terrace");
  * an order within the area;
  * active or not. An inactive table is hidden and kept on old bills.
* Managed on a new **Tables** page. Quick add: "Add tables 1 to 12 in Inside".
* **Permissions:** a new `tables.manage` permission (Admin and Manager roles) sets up tables. Anyone who
  can sell (`sales.create`) can open, add to, move and pay bills.

## At the till

* With the add-on, the till gets a **Tables** view next to the product grid:
  * tiles by area;
  * a free table is plain;
  * a table with an open bill shows its total, its item count and how long it has been open.
* A separate **Open bills** list shows every open bill, including named ones without a table.
* **Opening a bill:** tap a free table, or "New bill" with a name. The current cart can also be saved as
  a bill ("Save as bill"), so an order rung up at the counter can be kept open.
* **Adding:** an open bill loads into the cart. Items are added as usual (options and notes included) and
  saved to the bill. Each save is checked against the bill's latest version, so two devices adding at
  once do not overwrite each other. The second device is told to reload.
* **Changing:** quantities can be changed and items removed until the bill is paid. Removing an item is
  written to the audit log (who removed what, and when).
* **Moving:** a bill can move to another free table (the party changed tables).
* **Paying:** "Charge" works as today: payment methods, two currencies, change, customer, loyalty.
  * The sale is recorded and the bill closes in the same step, so a bill can never be paid twice. If two
    devices try, the second is told it was already paid.
  * Prices and promotions are those in force when the bill is paid.
* **Paying part (by item):** choose items and quantities ("2 of the 3 lattes"). They become a sale
  and the rest stays on the bill.
* **Cancelling:** a bill with nothing to pay can be cancelled (customer left before ordering). A bill with
  items needs a reason, and the cancellation is written to the audit log.

## Records

* An open bill is not a sale. It changes nothing in stock, accounting or reports until it is paid.
* The sale keeps a link to its bill, and the table name is printed on the receipt.
* A new **Cancelled bills** list (managers) shows cancelled bills with their items and reasons, so items
  removed without payment are visible.

## Data

* `dining_tables`: organisation, location, name, area, sort order, active; unique name per location.
* `open_orders`: organisation, location, table (nullable), name, status (`open` / `paid` / `cancelled`),
  opened by, opened at, version (for checks between devices), cancel reason, cancelled by and at.
  * Only one open bill per table, enforced by a partial unique index.
* `open_order_lines`: order, product, quantity, chosen options, note, line discount, added by and at.
* `sales.open_order_id`: the bill a sale paid (several sales when paid in parts).
* Migration `0015`: these tables, the feature `pos_advanced.tables` added to the Advanced POS plan, and
  the permission `tables.manage` given to Admin and Manager.

## API

* `GET/POST/PUT/DELETE /tables`, `POST /tables/bulk` (`tables.manage`); `GET /tables` also for the till.
* `GET /open-orders` (open bills for the location, with totals), `POST /open-orders` (open),
  `GET /open-orders/:id`, `PUT /open-orders/:id/lines` (save the cart with `version`; 409 if out of date),
  `POST /open-orders/:id/move`, `POST /open-orders/:id/cancel`.
* Paying: `POST /sales` with `openOrderId` (and `openOrderLines` for part of the bill). It is checked and
  closed in the sale's own transaction.

## Not in this piece

* Kitchen tickets, printers and cash drawers (hardware piece).
* Floor plan, merging two bills, splitting an amount evenly, service charge, tips.
* Open orders offline.
* Recipes and ingredient stock.

## Tests

* API:
  * table setup and permissions;
  * one bill per table;
  * saving with a stale version (409);
  * paying (full and part);
  * paying twice from two devices;
  * cancelling (with and without items);
  * add-on gating and lapse;
  * the receipt shows the table.
* Browser: set up tables, open a bill on a table from one tab, add items from another tab, move the
  bill, pay part, then pay the rest.
