# Item options (Advanced POS, second piece)

Goal: a café or restaurant sells one product with the customer's choices, such as size, sugar and ice
level, toppings or an extra shot. Each choice can change the price. This replaces creating a separate
product for every combination.

## Decisions (2026-12-07)

* **Packaging:** part of the paid Advanced POS add-on, with offline selling. Free shops keep variants.
* **Ingredients:** later, with recipes. This piece changes the price only.
* **Discounts:** promotions and line discounts apply to the whole item price, options included.
* **Item note:** a free-text note per cart line, printed on the receipt.

## Options and variants

| | Variants (exist today) | Options (this piece) |
|---|---|---|
| Example | T-shirt in S / M / L | Iced latte: Medium, 50% sugar, + pearls |
| Each one is | its own product with its own SKU, barcode and stock | a choice on one product |
| Stock | counted per variant | counted on the product only |
| Combinations | one product per combination | any combination, chosen at the till |

Variants stay as they are. A product can have both: for example, a "Tumbler" variant with a size option.

## Setting up

* **Option groups** belong to the business and can be reused across products. For example:
  * "Size": choose exactly 1. Small +0, Medium +2,000 ៛, Large +4,000 ៛.
  * "Sugar": choose exactly 1. 0%, 50%, 100% (default).
  * "Toppings": choose 0 to 3. Pearls +1,500 ៛, Jelly +1,500 ៛, Cheese foam +3,000 ៛.
* **Each group has:**
  * a name;
  * how many choices the customer makes: a minimum and a maximum, so "exactly 1" and "up to 3" are both
    possible;
  * its options, in order.
* **Each option has:**
  * a name;
  * a price change in the business currency (zero, more, or less);
  * whether it is chosen by default;
  * active or inactive. An inactive option is hidden at the till and kept on old sales.
* **Attaching groups to products:** on the product page, or for every product in a category at once (for
  example, Sugar and Ice on all drinks). Groups are shown in the order set for each product.
* **Permissions:** a new `options.manage` permission (given to the Admin and Manager roles) sets up option
  groups and attaches them to products. Cashiers see and choose options at the till.

## At the till

* Tapping a product that has options opens an options sheet:
  * required groups are marked;
  * defaults are already chosen;
  * the price updates as the cashier picks.
  * Adding is disabled until every required group is chosen.
* The same product with different choices goes on separate cart lines. With the same choices, the
  quantity goes up instead.
* Each cart line can take a short note (e.g. "less ice"), kept on the sale and printed on the receipt.
  A note makes it a separate line.
* The cart line shows the choices under the product name (e.g. "Medium · 50% sugar · + Pearls"), and can
  be tapped to change them.
* Scanning a barcode adds the product with its defaults. If a required group has no default, the sheet
  opens.
* Works offline: option groups are part of the catalogue saved on the device.

## Prices, discounts, tax, stock

* **Unit price** = the product's price + the price changes of the chosen options (converted to the sale
  currency like the product's price).
* **Promotions and discounts** apply to the whole item price, options included: 10% off an iced latte with
  pearls is 10% off both.
* **Tax:** options take the product's tax code.
* **Stock:** a sale takes stock off the product only. Using up ingredients (milk, pearls) comes later
  with recipes.
* **The server checks** the choices against the setup: the option exists, is active and belongs to a group
  on that product, and the minimum and maximum are respected. It also recalculates the price. A wrong
  choice is refused with a clear message.
* **Offline sales** whose options changed while offline: the sale keeps what the till charged and is
  flagged `price_changed` (or refused if an option no longer exists), as for products.

## Receipts and history

* The receipt, sale page and refunds show the choices under each item.
* What was chosen is copied onto the sale (group name, option name, price change), so later edits never
  change past sales.
* Refunds take back the whole line with its options, proportionally.
* Reports: "Options sold" (count and revenue per option, over a period) on the sales report.

## Data

* `option_groups`: org, name, min_select, max_select, active, sort.
* `options`: group, name, price_delta (money), is_default, active, sort.
* `product_option_groups`: product, group, sort.
* `sale_line_options`: sale line, option id (nullable), group_name, option_name, price_delta.
* `sale_lines.note`: the item note (up to 200 characters).
* `sale_lines.options_total`: the sum of the price changes per unit, so reports can tell the product's
  price from its options.
* Migration `0014`: these tables, feature `pos_advanced.options`, and the snapshot (products include their
  groups).

## Not in this piece

* Ingredients and recipes (stock used per option).
* Kitchen tickets and printers.
* Option-specific promotions (e.g. "free topping") and tax by option: done later, `docs/plans/option-extras.md`.
* Tables and open orders.

## Tests

* **Shared:** unit price with options; a promotion and a line discount on an item with options.
* **API:**
  * setting up groups and options, and attaching them to a product or a category;
  * a sale with options (price, snapshot on the line, receipt);
  * refused choices: missing required group, too many choices, an option from another product, an
    inactive option;
  * refunds and voids; an offline sale with a changed option price;
  * the add-on gate.
* **Browser:** set up Size and Toppings, sell a Large with two toppings and a Medium with none (two lines),
  check the receipt and the options report.
