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

| Scheme | Employee | Employer | Assumed wage floor / ceiling (KHR) | Effective | Reference |
|---|---:|---:|---|---|---|
| Pension | 2% | 2% | 400,000 / 1,200,000 | 2022-10-01 → 2026-10-31 | Sub-decree 32 on pension scheme — *verify* |
| Pension | 2% | 2% | 600,000 / 1,500,000 | from 2026-11-01 | Sub-decree 32; Prakas 234/26 contributory wage band — *verify* |
| Occupational risk | — | 0.8% | 400,000 / 1,200,000 | 2008-01-01 → 2026-10-31 | NSSF occupational risk scheme — *verify* |
| Occupational risk | — | 0.8% | 600,000 / 1,500,000 | from 2026-11-01 | Prakas 234/26 (band applies to all schemes) — *verify* |
| Health care | — | 2.6% | 400,000 / 1,200,000 | 2016-01-01 → 2026-10-31 | NSSF health care scheme — *verify* |
| Health care | — | 2.6% | 600,000 / 1,500,000 | from 2026-11-01 | Prakas 234/26 (band applies to all schemes) — *verify* |

Every scheme is versioned; payroll uses the latest version in force on the period end (audit F-05, F-11). Bands before 2018 are not modelled. The pension rate is scheduled to change from October 2027; the new rate is **not** seeded until confirmed — add a new effective-dated row in Tax → Contributions.

## Changing tax rules

Users with `tax.manage` edit codes, rates, effective dates, brackets, allowances and schemes in the Tax settings screen — no code change. Changes are audited; past documents keep the rate they were calculated with (rates are copied onto document lines).
