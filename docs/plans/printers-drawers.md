# Printers and cash drawer (Advanced POS, fourth piece)

Receipts print straight to a thermal receipt printer, the cash drawer opens by itself on cash sales, and
items on open bills print as tickets on kitchen and bar printers.

## Decisions (2026-12-08)

* **Printers:** USB, from the browser (Chrome or Edge on a computer or Android tablet: WebUSB and Web
  Serial). Nothing to install. Other browsers (Safari, Firefox, iPad) keep the print dialog. Network
  printers need a helper app and are not in this piece.
* **Kitchen tickets:** included.
* **Opening the drawer without a sale:** a new permission, `drawer.open`, given to Cashier, Manager and
  Administrator; every opening is logged with a reason.
* **Auto-print:** a setting per device: always, ask (default) or only on request. The drawer opens on
  cash sales either way, if one is attached.

## Packaging

Feature `pos_advanced.hardware` ("Printers and cash drawer") in the existing Advanced POS plan, added by
migration `0016` (as `0015` did for tables). Permissions: `drawer.open` (Cashier, Manager, Admin) and
`printers.manage` (set up kitchen stations; Manager, Admin). When the add-on ends the till goes back to
the print dialog; no tickets are made and the drawer cannot be opened without a sale.

## Printing

* Thermal printers speak ESC/POS. Text mode cannot print Khmer or the riel sign, so every receipt and
  ticket is drawn as a picture (canvas, 1 bit) and sent as a raster image (`GS v 0`). 58 mm paper is
  384 dots wide, 80 mm is 576.
* The drawer is plugged into the receipt printer: the till sends the printer's drawer pulse (`ESC p`).
* **This device** (kept in the browser, per business): the receipt printer (USB or serial), paper width,
  auto-print, whether a drawer is attached, and which printer each kitchen station prints on. The browser
  remembers a printer once allowed, so it reconnects without asking.

## Kitchen tickets

* **Stations** (managers): a name ("Kitchen", "Bar") and the product categories it makes. Items in other
  categories print nowhere.
* **What is sent:** the bill keeps, per item (product, options, note), how many were sent and not yet
  paid. Sending compares the bill with that: more items → an order ticket per station; fewer (taken off a
  bill after sending) → a **void** ticket. Paying sends anything not yet sent, then the paid items are no
  longer outstanding. Cancelling a bill voids everything sent and not paid.
* **When:** on **Send** (bill header), when the cashier leaves the bill, and when it is paid. A counter
  sale (no bill) sends its items when it is completed online. Offline sales send nothing.
* **Printing tickets:** tickets wait on the server. A device with a station's printer collects them every
  few seconds (claimed in one statement, so two devices never print the same ticket) and prints them.
  **Kitchen tickets** lists today's tickets; **Print again** puts one back in the queue.

## Cash drawer

* Opens on any sale paid (partly) in cash, online or offline, when the device has a drawer.
* **Open drawer** at the till (with `drawer.open`): a reason is required; logged as `cash_drawer.opened`.

## Not in this piece

Network printers, label and barcode printers, customer displays, card terminals, scales; kitchen display
screens (the tickets page can be left open, but nothing is "bumped"); per-store stations.

## Tests

* Encoder: raster bytes, drawer pulse, cut. Ticket and receipt layouts (pure builders).
* API: feature gating; stations; send → tickets per station; send again → nothing; fewer → void; pay a bill
  sends the rest; cancel voids; counter sale; claim is exclusive; print again; drawer reason + audit.
* Browser: a fake USB printer records the bytes: receipt after a sale, drawer pulse on cash, open drawer
  with a reason, a kitchen ticket when the bill is left.
