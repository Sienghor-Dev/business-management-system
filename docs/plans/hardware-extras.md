# Devices in the browser (Pro)

Status: built on branch `feature-backlog`. Inside the Pro feature `pos_advanced.hardware` (renamed
"Printers and devices"); no new plan or add-on. Everything runs in the browser (Chrome or Edge for the scale);
**not** included: card terminals and network (Wi-Fi/LAN) printers.

## Kitchen screen with bump

* A station can be set to **Show on a kitchen screen** (Printers → Stations). Its tickets are no longer printed:
  a printer set up for it on a till gets nothing (the claim skips screen stations).
* `/kitchen` (full screen, own layout): orders of the stations chosen on that screen (kept on the device),
  oldest first, with how long each has waited (amber from 10 min, red from 20). Void tickets say **Stop
  making**. Tap **Done** — or press 1–9 on a keyboard or bump bar for the n-th order — to bump it. A beep for
  each new order (can be switched off). **Done (n)** lists the last half hour's bumped orders to bring one back.
* API: `GET /kitchen-screen?stationIds=a,b`, `POST /kitchen-tickets/:id/bump` (idempotent; only a waiting
  ticket changes), bring back = existing `POST /kitchen-tickets/:id/reprint` (also clears the bump).
* Permission `kitchen.display` (Cashier, Manager, Admin; a business can make a "Kitchen" role with only it).
  Someone with only this permission lands on the kitchen screen.
* Screens poll every 4 s; offline they say so and catch up when the connection returns.

## Customer screen

* On the till, **Open the customer screen** opens a second window (drag it onto the screen facing the
  customer; double-click for full screen). It shows the items, discounts, tax, the total (and the total in
  riel when the business uses two currencies), then "Thank you" with the amount paid and the change, until
  the next sale starts.
* The till and the window talk inside the browser (BroadcastChannel): no server, works offline, same computer.

## Labels

* `/labels` (Stock → Labels): find products, choose how many labels of each, label size (presets or any
  size 15–150 mm, kept on the device), price on or off. The barcode is **Code 128** of the product's barcode,
  or its SKU when it has none (digits-only codes of even length use the compact code set C). Codes with
  characters a barcode cannot hold print the name and price only (the page says which).
* Printed through the browser's print dialog, one label per page of the label size, so any label printer
  installed on the computer works (choose no margins, 100 % scale). Barcode drawn as SVG by
  `modules/hardware/code128.ts` (unit tested, including a round trip through the bar widths).

## Scale

* Printers → Scale: connect a serial or USB-serial scale (Web Serial), its speed, and whether it must be
  asked for the weight ("W") or sends it all the time. **Read the weight** tests it.
* At the till, an item whose unit is a weight (kg, g, lb, oz) is weighed when added: the steady weight on the
  scale becomes its quantity in the item's unit; adding it again adds the next weight; **Weigh** on the line
  weighs again. Readings like `ST,GS,+  1.234kg`, `US,…` (still moving: waits), `0.750 kg`, `250 g` are
  understood (`scale-parse.ts`, unit tested). No stable weight within 4 s: the cashier is told, nothing changes.
* Not offline-specific: the scale works offline, but the saved catalogue has no units, so offline the weight is
  typed in.

## Data

Migration `0024`: `kitchen_stations.display`, `kitchen_tickets.bumped_at/bumped_by` (status `bumped`),
permission `kitchen.display`, feature renamed and described.

## Tests

* API `test/kitchen-screen.test.ts`: screen shows only screen stations, oldest first; printers never get them;
  bump once (twice is harmless); bring back; permission and bad ids.
* Web unit: Code 128, label page, scale readings.
* e2e `e2e/hardware-extras.spec.ts`: fake serial scale weighs 0.75 kg; customer screen shows cart and thanks;
  kitchen screen bump, bring back and key 1; labels with barcodes.
