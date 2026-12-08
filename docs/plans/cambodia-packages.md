# Packages for Cambodia

Decided 2026-12-08. The paid add-ons are replaced by two tiers on top of Free, plus one add-on.

## Why

Before this change a business that wanted everything bought four add-ons: Finance & Accounting $29, Advanced POS $12, CRM & Loyalty $9 and Multi-warehouse $15. That came to **$65 a month**, while Cambodian rivals charge a single shop about $9–25. Paying feature by feature also felt like being nickel-and-dimed.

## What the research found (December 2026)

Three research tracks: Cambodian vendors, regional SaaS pricing, and Cambodian SME economics and rules. Prices come from vendor pages and were not checked independently.

| Finding | Evidence |
|---|---|
| A café or shop till in Cambodia costs **$12–25 a month**, or **$99–165 a year** | LeangPos $12, KetLuy $15, XSide $19, SOPPOS $9–25; 1shop $99/yr, Point hub $99/yr, VEHA $165/yr |
| Local vendors unlock features by **moving up a tier**, not with add-ons | SOPPOS (9 tiers), XSide (Starter/Growth/Business), LeangPos (Starter/Professional) |
| Paying yearly with **"2 months free"** is the norm | XSide, LeangPos, SOPPOS, POSFlow, Loyverse |
| Accounting tools cost more: **$22–55 a month** | LocalizeBook $27.50–55; Odoo $17–32 per user |
| In the region, offline selling, tables and kitchen printing come **inside** the F&B tier, not as add-ons | KiotViet, Sapo, Qashier, Loyverse |
| Extra branches are charged separately everywhere | KiotViet, Sapo, Moka and Majoo charge per branch |
| Micro shops are informal and price-sensitive. The garment minimum wage is $210 a month (2026) | 99.8% of establishments are MSMEs; about 6% are formally registered |
| Registered businesses need proper books | Every company is a medium taxpayer (CIFRS accounts); proper records avoid the 1% minimum tax; NSSF registration rules from Nov 2026; CamInvoice e-invoicing is coming |
| There is a free competitor | Since Aug 2026 the government and Bill24 give registered informal businesses a free year of POS |

## The packages

| | Free | Pro | Business | Multi-branch (add-on) |
|---|---|---|---|---|
| Price | $0 | **$9/month · $90/year** | **$25/month · $250/year** | **$12/month · $120/year** |
| Price in riel | ៛0 | ៛36,000/month · ៛360,000/year | ៛100,000/month · ៛1,000,000/year | ៛48,000/month · ៛480,000/year |
| Who it is for | Micro shops, trying the product | Cafés, restaurants, shops | Registered businesses that keep books | Any plan with more than one store or warehouse |
| Features | POS, inventory, counts, transfers, customer profiles, basic reports | Free + offline selling, item options, tables and open bills, receipt/kitchen printers and cash drawer, loyalty points | Pro + purchasing, costing, expenses, ledger, cash & bank, cash closing, period closing, receivables, financial reports, tax, payroll | Unlimited locations |
| Limits | 5 users · 2,000 products · 1 location | 10 users · unlimited products | 20 users · unlimited products | Unlimited locations |
| Trial | — | 14 days | 14 days | 14 days |

A single shop now pays at most **$25** for everything ($65 before). A chain pays $37 ($25 + $12).

Payroll stays a hidden standalone plan ($12) for businesses that need only payroll; admins can offer it.

## How it works in the system

* Pro and Business are ordinary plans that are not add-ons (`is_addon = false`), ordered after Free. Every business keeps its Free subscription, and a tier adds its features on top. Entitlements already combine all of a business's subscriptions, so the tiers need no new code.
* The subscription page lists the tiers first. Each card shows only what it adds ("Everything in Pro, plus …"). Yearly prices appear with the months saved, and add-ons sit in their own section. A plan whose features a live plan already covers shows "Included in Business" instead of trial buttons.
* The sidebar prompt suggests the next tier: Pro if the business doesn't have Advanced POS features, otherwise Business.

## Prices in riel (migration 0018)

Every paid plan has a riel price next to its dollar price, set at ៛4,000 per dollar and rounded so it can be paid exactly by KHQR. Riel prices are prices of their own: they do not follow the exchange rate. Administrators set them in **Plans & modules** (monthly and yearly price in riel), and editing a plan keeps both currencies. The subscription page shows the dollar price large, with the riel prices under it. A plan priced only in riel shows riel alone. Migration `0018` adds riel prices to existing databases, without overwriting a riel price an administrator has already set; the seed adds them on new ones.

## Moving existing customers (migration 0017)

* Live subscriptions move: **Finance → Business**, **Advanced POS → Pro**, **CRM & Loyalty → Pro**. Each tier holds at least the features the plans it replaces held, including features an administrator had added to them, so nobody loses anything. Finance subscribers gain Advanced POS and loyalty, and pay less.
* A business can hold one live subscription per plan. If two old subscriptions map to the same tier (Advanced POS and CRM & Loyalty both become Pro), the stronger one moves: paid before trial, then the later end date. The other stays on its retired plan and keeps working until it ends.
* A moved subscription's price is set to the new plan's price for the same billing interval. Every move writes a `plan_changed` event with the old and new plan codes.
* Activation requests not yet handled now ask for the tier.
* Finance & Accounting, Advanced POS and CRM & Loyalty are archived and hidden. Expired and cancelled subscriptions stay on them as history.
* Multi-warehouse & Branches is renamed **Multi-branch**. Its $15 placeholder price becomes $12; a price an administrator had already changed is kept. A $120 yearly price is added.
* On a fresh database the migration changes nothing and the seed creates the new catalogue.

A business that had both Finance and Advanced POS ends up with Business and Pro side by side. Pro is redundant there: **admins should not renew it**. The subscription page shows Pro as "Included in Business".

## Open questions

* **Paying online.** Billing is still manual. KHQR, ABA PayWay or Wing are the expected ways to pay.
* **VAT.** Prices are shown before VAT. Decide with the tax adviser how the 10% applies once the company is registered.
* **Hardware bundles.** Local resellers sell a till with a printer and 1 year of software for $200–900. This could be a reseller offer, not a plan.
* **Price per branch.** Multi-branch is one flat price for unlimited locations. Charging per branch needs a quantity on subscriptions, which does not exist yet.
