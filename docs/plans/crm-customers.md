# CRM & Customers (profiles + loyalty)

Decided 2026-12-07: customer profiles are part of the **Free** plan; **loyalty points** are the paid
**CRM & Loyalty** add-on (starting price in the seed, set for real in Platform admin). Selling on
credit, balances and customer payments stay in **Finance** (`finance.receivables`). Profiles and
loyalty ship together. Messaging (Telegram/SMS) and customer groups come later.

## Packaging

| Feature | Plan | What it unlocks |
|---|---|---|
| `crm.customers` | Free | Customers page and profiles, purchase history, find/add a customer at the till, CSV import/export |
| `crm.loyalty` | CRM & Loyalty add-on | Earn and redeem points, loyalty rules, point adjustments |
| `finance.receivables` | Finance | Pay later, balances, customer payments (unchanged) |

Permissions: `customers.view` / `customers.manage` move from `finance.receivables` to `crm.customers`
(the credit routes now also require `finance.receivables` explicitly). New: `customers.create` (add a
customer at the till: cashiers, managers) and `loyalty.manage` (rules and adjustments: managers,
administrators). Migration 0012 updates existing businesses: the Free plan gains `crm.customers`, the
`crm` module becomes available, and the new permissions reach the existing system roles.

## Profiles

Customer: name, phone (unique per business when given), email, birthday, tags, notes, plus the
existing credit fields. Profile page: total spent, visits, average basket, first and last visit,
favourite products, purchase history (sales list filtered by customer), points and their history,
and — with Finance — the balance owed, credit sales and receiving payments.

## Loyalty rules

- Settings (base currency): **spend per point** (e.g. 1,000 ៛ earns 1 point), **point value** when
  redeemed (e.g. 1 point = 10 ៛), **minimum points to redeem**, on/off.
- **Earn** on every completed sale with a saved customer: `floor(sale total / spend per point)`. The
  total is after all discounts, including points used on the sale.
- **Redeem** at the till: points × point value becomes an order-level discount (allocated to the
  lines like any order discount, so tax and revenue follow). Cashiers may redeem without the
  discount permission. Never more than the customer's balance or the amount left to pay.
- **Void**: the sale never happened: earned points are taken back and redeemed points returned.
- **Refund**: earned points are taken back in proportion to the amount refunded (cumulatively, so a
  full refund takes back exactly what was earned). Redeemed points are not returned on a refund;
  their value is already part of the refunded amounts.
- **Adjust**: a manager adds or removes points with a reason.
- Every change is a row in `loyalty_transactions` (signed points, balance after); the customer's
  balance is kept on the customer row, updated under a row lock in the same transaction. A
  balance may go below zero when points earned on a refunded sale were already spent.

Accounting: a redemption is a sales discount (revenue is posted net). Deferring revenue for points
not yet redeemed (IFRS 15 customer loyalty programmes) is **not** done — question for the tax
adviser, alongside decisions 1–4.
