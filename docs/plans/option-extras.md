# Item-option extras

Backlog piece after restaurant extras (Pro and Multi-branch, inside the existing feature
`pos_advanced.options`, migration `0022`). Item options themselves: `docs/plans/item-options.md`.

## What the shop gets

* **Promotions on options.** A promotion can apply to **Item options** instead of products or categories: its
  discount comes off the price the chosen options add, on any item they are chosen with. "Free pearls" is
  100% off the Pearls option; "1,000 off any topping" is an amount off the toppings named. Set on the
  Promotions page; the list shows "Options: Toppings: Pearls".
* **Tax by option.** An option can tax the item with another tax code (column **Tax** in the option editor,
  shown when the business is VAT registered and the user can see tax codes). Typical use: **Take away**
  zero-rated, or a code for a "with alcohol" choice.

## Rules

* Promotions still give **one promotion per item**, the one worth most to the customer, as before: free
  pearls (1,500) beats 10% off a 9,000 drink (900); they do not add up. Limits (total units, units per sale)
  count items as before.
* An options promotion's discount per unit is a percentage of, or an amount off (at most), the price the
  named options add on that item, and never more than the item's unit price. Options that take the price
  down (Small −1,000) are not discounted. A line without any of the options does not match.
* A promotion on options needs the item options feature; the options must belong to the business. Removing
  an option removes it from its promotions.
* Tax by option replaces the item's tax code for the whole line, so each sale line keeps one tax code and
  postings, VAT reports and refunds work as before. Two chosen options that set different codes are refused
  ("The options chosen for … set different taxes"). Without the tax engine nothing changes.
* The offline catalogue carries each option's tax rate and each promotion's options; the till prices offline
  sales the same way (shared pricing code).

## Not done

* Several promotions adding up on one item.
* Tax split within a line (part of the item at one rate, an option at another).
