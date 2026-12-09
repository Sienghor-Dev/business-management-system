# Three plans

Decided 2026-12-09. This replaces Free / Pro / Business with the Multi-branch add-on (`cambodia-packages.md`) with three plans that are easy to choose between.

## The plans

| | Free | Pro | Multi-branch |
|---|---|---|---|
| Price | $0 | **$9/month · $90/year** | **$19/month · $190/year** |
| Price in riel | ៛0 | ៛36,000/month · ៛360,000/year | ៛76,000/month · ៛760,000/year |
| Who it is for | Micro shops, trying the product | Any single shop, café or restaurant | Businesses with more than one shop or warehouse |
| Features | POS, inventory, counts, transfers, customer profiles, basic reports | **Every feature**: Free + offline selling, item options, tables and open bills, printers and cash drawer, loyalty, purchasing, costing, expenses, accounting, cash & bank, cash closing, period closing, receivables, financial reports, tax, payroll | Everything in Pro + multiple locations |
| Limits | 5 users · 2,000 products · 1 location | 20 users · unlimited products · 1 location | Unlimited users, products and locations |
| Trial | — | 14 days | 14 days |

## Why these prices

The user asked for a price every small business can accept. Cambodian shop tills cost $12–25 a month for the till alone (LeangPos $12, KetLuy $15, XSide $19, SOPPOS $9–25); accounting tools cost $22–55. The garment minimum wage is $210 a month. At **$9** Pro is the cheapest full package on the market, and current Pro customers keep their price. Multi-branch at **$19** is about the price of one competitor's single-shop till, and is still one flat price however many branches. Yearly is ten months' price ("2 months free"), as local vendors do.

## Moving existing customers (migration 0019)

* Pro gains every feature Business sold (including features an administrator had added), and its user limit goes from 10 to 20 (a limit an administrator changed is kept).
* Live Business subscriptions move to Pro, at Pro's price for the same billing interval and currency, with a `plan_changed` event. Business customers get the same features for $9 instead of $25.
* A business that already had a live Pro next to its Business keeps both; Pro now covers everything, and the Business subscription runs out on its own.
* Multi-branch stops being an add-on and gains every Pro feature, with unlimited users and products. Its prices move from $12 / $120 / ៛48,000 / ៛480,000 to $19 / $190 / ៛76,000 / ៛760,000. Prices are versioned: the old rows are deactivated, so a business already on Multi-branch keeps paying its old price until an administrator renews it at the new one. It also gains every Pro feature, so a Pro subscription beside it shows "Included in Multi-branch" and should not be renewed.
* Open activation requests for Business now ask for Pro. Business is archived and hidden.
* On a fresh database the migration changes nothing and the seed creates the three plans.

The hidden Payroll add-on stays for administrators to offer.

## Open questions

Same as `cambodia-packages.md`: paying online (KHQR, ABA PayWay, Wing), VAT on prices, hardware bundles. Charging per branch would need a quantity on subscriptions.
