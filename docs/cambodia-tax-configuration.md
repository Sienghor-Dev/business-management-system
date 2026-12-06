# Cambodia tax configuration

> **Status:** starting configuration only. The application computes taxes from versioned, editable configuration; it does **not** claim GDT compliance and does not file returns with the General Department of Taxation (GDT). Every seeded value carries a legal reference and effective date and must be verified by the business's tax adviser.

## Business tax profile (`tax_profiles`)

Per organization: taxpayer class (small / medium / large / unregistered), VAT registration and VATTIN, whether selling prices include VAT, default sales/purchase tax codes. Businesses that are not VAT-registered keep the default `NONE` tax code and are never charged VAT automatically.

## VAT tax codes (seeded when Finance/Tax is activated)

| Code | Name | Treatment | Rate | Notes |
|---|---|---|---:|---|
| `VAT10` | VAT standard | standard | 10% | Law on Taxation; standard rate for taxable supplies |
| `VAT0` | VAT zero-rated | zero_rated | 0% | Exports and other qualifying zero-rated supplies |
| `EXEMPT` | VAT exempt | exempt | 0% | Supplies exempt under the Law on Taxation |
| `OOS` | Out of scope | out_of_scope | 0% | Not a supply for VAT purposes |
| `NONE` | No VAT (not registered) | out_of_scope | 0% | Default for non-registered businesses |

Rates are rows in `tax_rates` with `effective_from` / `effective_to`; a rate change is a new row, and history is preserved. Each code maps to output (liability) and input (recoverable asset) accounts, and can be flagged *input not recoverable* (VAT then capitalized into cost/expense).

## Withholding tax rules (`withholding_tax_rules`)

Seeded examples (edit or extend as advised): services by a resident individual 15%; rent of movable/immovable property paid to residents 10%; interest paid by non-bank to residents 15%; payments to non-residents (interest, royalties, services, dividends) 14%. Applied on expenses/bills, posted to `withholding_tax_payable`.

## Tax on salary (`salary_tax_schemes`, `salary_tax_brackets`)

**Resident employees — progressive monthly scale (KHR)**, effective 2021-01-01, reference: Law on Taxation (2023) & Prakas on tax on salary; MEF salary tax dataset:

| Monthly taxable salary (KHR) | Rate |
|---|---:|
| 0 – 1,500,000 | 0% |
| 1,500,001 – 2,000,000 | 5% |
| 2,000,001 – 8,500,000 | 10% |
| 8,500,001 – 12,500,000 | 15% |
| Above 12,500,000 | 20% |

* **Dependent allowance:** KHR 150,000 per qualifying dependent (dependent spouse, minor children) deducted from the resident tax base per month — *verify current amount with GDT*.
* **Non-resident employees:** flat 20% of Cambodia-source salary; no dependent allowance.
* **Fringe benefits:** 20% on the market value of fringe benefits, borne and withheld by the employer.
* Salary paid in USD is converted to KHR for tax using the rate on the payroll run (`taxExchangeRate`), which the business should set to the official GDT rate for the month.

Calculation (resident): `taxable = gross taxable earnings − employee social security (if configured to reduce the base) − dependents × allowance`; tax is the progressive scale applied bracket by bracket.

## Social security (NSSF) — `contribution_schemes`

Updated in Phase 8 (2026-11-30). **Every row below is `pending_adviser_verification`** until a Cambodian adviser has checked the Khmer legal instruments and their annexes.

| Scheme | Employee | Employer | Contributory wage floor / ceiling (KHR) | Effective (contribution period) | Sources |
|---|---:|---:|---|---|---|
| Pension | 2% | 2% | 400,000 / 1,200,000 | 2022-10 → 2026-10 | Sub-Decree No. 32; prior band (secondary) |
| Pension | 2% | 2% | 600,000 / 1,500,000 | 2026-11 → 2027-09 | Sub-Decree No. 32; Inter-Ministerial Prakas No. 234/26; NSSF Notification No. 3135/26 |
| Pension (phase 2) | **4%** | **4%** | 600,000 / 1,500,000 | **from 2027-10** | Sub-Decree No. 32 (second phase, 8% total) |
| Occupational risk | — | 0.8% | 400,000 / 1,200,000 | 2008-01 → 2026-10 | Prakas No. 449 (rates); prior band |
| Occupational risk | — | 0.8% | 600,000 / 1,500,000 | from 2026-11 | Prakas 449; Prakas 234/26; Notification 3135/26 |
| Health care | — | 2.6% | 400,000 / 1,200,000 | 2016-01 → 2026-10 | Prakas No. 449 (rates); prior band |
| Health care | — | 2.6% | 600,000 / 1,500,000 | from 2026-11 | Prakas 449; Prakas 234/26; Notification 3135/26 |

**Rate selection.** Payroll uses, per scheme, the latest version in force on the payroll period's end date — so a September 2027 run uses 2% + 2% and an October 2027 run 4% + 4%, and a back-dated 2025 run still uses the 2025 band. Old versions are never overwritten: a change is a new version (`POST /finance/tax/contributions/:code/versions`, forward-only), and the previous one is closed the day before.

**Each version records** its legal reference, structured `sourceReferences` (title, number, date, primary/secondary, language), `calculationMethod`, `verificationStatus` (`pending_adviser_verification` / `verified`), who verified it and when (`POST /finance/tax/contributions/:id/verification`, audited), and who created it. Administrator change history = the audit log (`tax.contribution_version_added`, `tax.contribution_verification`, with before/after values).

**Calculation method — open question for the adviser.** The system computes each contribution as *rate × actual monthly wage clamped to [floor, ceiling]* (`capped_actual_wage`). NSSF Prakas No. 449 historically defined OR and health-care contributions on an **assumed-wage table** (a contribution per wage level). Whether Prakas 234/26 keeps a wage table, and its rows, could not be confirmed from public sources; if it does, results can differ by up to one table step. This is listed as a production blocker; no table was invented. Public secondary sources consulted also disagree on dates (one cites the inter-ministerial Prakas as effective 19 Oct 2026, the NSSF implements from the November 2026 contribution period) — the November 2026 contribution period is configured as instructed.

## Prepayment of tax on income (PToI) — Phase 8, audit F-13

> Working calculation from configured rules. **Pending Cambodian tax-adviser verification. The system does not claim tax compliance and does not file with the GDT.**

**Configuration (data, not code).** `income_tax_rules`, effective-dated per business; a rate change is a new forward-only version (`POST /finance/tax/income-tax/rules`).

| Rule | Rate | Base | Payment | Other settings | Reference | Status |
|---|---:|---|---|---|---|---|
| Monthly prepayment of tax on income | 1% | Previous month's turnover, inclusive of applicable taxes except VAT | By the 20th of the following month | Classes small/medium/large; regime self-assessment; credit carry-forward limit: none configured; creditable against minimum tax: yes | Law on Taxation 2023 (NS/RKM/0523/007), Art. 28 | pending adviser verification |
| Annual minimum tax | 1% | Annual turnover, inclusive of taxes except VAT | With the annual return | Applies only when the profile says *subject to minimum tax* (off by default) | Law on Taxation 2023 | pending adviser verification |

The minimum-tax row was seeded (dormant) so the annual interaction can be modelled; it was not part of the approved PToI configuration — confirm or change it before use.

**Who owes it — never automatic.** The tax profile carries `prepaymentEnabled` + `prepaymentEnabledFrom` (off for every business until a `tax.manage` user enables it), `taxpayerClass`, `incomeTaxRegime` (`self_assessment` / `exempt_entity`), QIP flag and reference, and `subjectToMinimumTax`. A month is calculated only if prepayment is enabled for that month, a rule is in force, and the class and regime are covered by the rule.

**Exemptions.** `income_tax_exemptions`: QIP tax holidays and statutory exemptions, inclusive date ranges, each saying whether it exempts the prepayment and/or the minimum tax. Days covered by an exemption are excluded from that month's base — a holiday ending on 15 March taxes only 16–31 March turnover; a fully covered month is recorded as `exempt` with amount 0. An exemption cannot be added over a month already recorded.

**Turnover base** for a month (base currency, non-exempt days only): net sales after line discounts (`sale_lines.net_amount`, which excludes VAT) − refunds dated in the month + taxes other than VAT charged on those lines (tax codes with `taxType ≠ vat`, e.g. specific tax) + revenue booked by manual/adjustment journals to revenue accounts. Other income (account type `other_income`, e.g. 4900) is not turnover. A negative month owes 0. Amount = base × rule rate, rounded to the base currency's minor unit (no further rounding is assumed — verify whether the GDT rounds KHR to 100 riel).

**Workflow.** Calculate (`POST /finance/tax/income-tax/prepayments {month}`; recalculable until recorded) → Record (`…/:id/record`; recalculates from the books, then posts) → Pay (`…/:id/payment`, from a base-currency cash/bank account; late payment is noted in the audit). Annual settlement: `POST /finance/tax/income-tax/settlements {taxYear, taxOnIncome}` where *tax on income* is the figure from the annual return prepared with the adviser (the system does not compute taxable profit).

**Annual settlement rules.** Tax due = max(tax on income, minimum tax if subject and not exempt for the whole year). Credits = this year's **paid** prepayments + credit brought forward, applied oldest first (FIFO); lots older than the configured carry-forward limit expire first and are written off; the rest is carried forward as lots by year of origin. A year with unrecorded/unpaid months, or with an earlier unsettled year, is refused. `GET /finance/tax/income-tax` shows the carried-forward lots and reconciles them with the ledger balance of the prepaid-tax account.

**Assumptions requiring adviser confirmation:** applicable taxpayer classes/regimes; whether the "previous month's turnover" includes other income; whether manual revenue journals belong in the base; rounding; filing deadline adjustments for weekends/holidays (the due date is the configured day, not adjusted); whether unused credits expire and after how long; whether credits offset the minimum tax; the effective date of the seeded row (a starting-configuration placeholder from 2000-01-01; only months after the business's own enable date are ever calculated).

## Changing tax rules

Users with `tax.manage` edit codes, rates, effective dates, brackets, allowances and schemes in the Tax settings screen — no code change. Changes are audited; past documents keep the rate they were calculated with (rates are copied onto document lines).
