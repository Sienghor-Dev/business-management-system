# Recipes and ingredients

Backlog piece after the three plans (Pro and Multi-branch, feature `pos_advanced.recipes`, migration `0020`).
Item options changed the price only; ingredient stock was left for this piece (`docs/plans/item-options.md`).

## What the shop gets

* **Ingredients and supplies** are ordinary products that keep stock, with **Sold at the till** off (milk,
  coffee beans, cups). They are bought, received, counted and transferred like any stock, but the till does not
  offer them. The Products list filters "Ingredients and supplies".
* **A recipe** on a product says what one unit uses: Latte = 18 g coffee beans + 0.2 L milk + 1 cup. It is set
  on the product's page (managers: `recipes.manage`). With finance costing, the card shows each ingredient's
  average cost and the cost of one.
* **Option ingredients** say what a choice adds or takes away, per item: Large = +0.1 L milk and +9 g beans;
  Oat = −0.2 L milk and +0.2 L oat milk. Set from **Item options → Ingredients**. They apply to any product
  offering the option, with or without a recipe.

## Rules

* A product with a recipe is **made to order**: it keeps no stock of its own (saving a recipe turns its stock
  tracking off, and is refused while it has stock on hand). Turning tracking back on is refused until the
  recipe is removed.
* Ingredients must keep stock (stock items, tracked), cannot be variant groups, and cannot have a recipe
  themselves (no nesting). A product used as an ingredient cannot get a recipe.
* At a sale, each line uses recipe quantity + option quantities per unit, times the quantity sold; an
  ingredient whose total is zero or less is not used. Ingredients come off the stock of the store that sold the
  item, in the sale's transaction, as `sale` movements whose reason names the item ("Sale S-000123: Latte").
* Not enough of an ingredient refuses the sale online, naming the ingredient (unless the business allows
  negative stock). Offline sales are recorded anyway and flagged "stock below zero", like any other item.
* The line's cost (COGS) is the cost of the ingredients used (plus the item's own stock, if any). Postings are
  unchanged: they already use the line cost.
* What each line used is kept on the sale (`sale_line_ingredients`, with cost). The sale page lists it; costs
  are shown only to people who see costs; receipts show neither.
* A **void** puts every ingredient back at the cost it left at. A **refund with restock** returns the
  refunded share of each ingredient (quantities telescope, so successive refunds return exactly what was
  used); a refund without restock leaves them used.
* When the plan ends, sales keep using ingredients (stock stays right); recipes can no longer be changed.

## Not in this piece

* Batch production (bake 40 loaves into stock), yields and waste percentages.
* Units of measure conversion (buy milk by the carton, use it by the litre): ingredients are used in the unit
  they are stocked in.
* "Can make N more" at the till from ingredient stock.
