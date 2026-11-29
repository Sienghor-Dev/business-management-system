CREATE TABLE "income_tax_exemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"description" text NOT NULL,
	"reference" text,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"exempts_prepayment" boolean DEFAULT true NOT NULL,
	"exempts_minimum_tax" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "income_tax_exemption_dates" CHECK ("income_tax_exemptions"."effective_to" IS NULL OR "income_tax_exemptions"."effective_to" >= "income_tax_exemptions"."effective_from")
);
--> statement-breakpoint
CREATE TABLE "income_tax_prepayments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"period_month" date NOT NULL,
	"rule_id" uuid,
	"rate" numeric(9, 6) NOT NULL,
	"turnover_base" numeric(19, 4) NOT NULL,
	"sales_net" numeric(19, 4) DEFAULT '0' NOT NULL,
	"other_taxes" numeric(19, 4) DEFAULT '0' NOT NULL,
	"other_revenue" numeric(19, 4) DEFAULT '0' NOT NULL,
	"exempt_days" integer DEFAULT 0 NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"due_date" date NOT NULL,
	"status" text NOT NULL,
	"record_entry_id" uuid,
	"payment_entry_id" uuid,
	"payment_date" date,
	"payment_reference" text,
	"calculated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "income_tax_prepayment_amount" CHECK ("income_tax_prepayments"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "income_tax_rules" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"name" text NOT NULL,
	"rate" numeric(9, 6) NOT NULL,
	"basis" text DEFAULT 'turnover_incl_taxes_excl_vat' NOT NULL,
	"payment_due_day" integer,
	"applicable_classes" jsonb DEFAULT '["small","medium","large"]'::jsonb NOT NULL,
	"applicable_regimes" jsonb DEFAULT '["self_assessment"]'::jsonb NOT NULL,
	"credit_carry_forward_years" integer,
	"creditable_against_minimum_tax" boolean DEFAULT true NOT NULL,
	"effective_from" date NOT NULL,
	"effective_to" date,
	"legal_reference" text,
	"source_references" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verification_status" text DEFAULT 'pending_adviser_verification' NOT NULL,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "income_tax_rule_rate" CHECK ("income_tax_rules"."rate" >= 0 AND "income_tax_rules"."rate" <= 100),
	CONSTRAINT "income_tax_rule_due_day" CHECK ("income_tax_rules"."payment_due_day" IS NULL OR ("income_tax_rules"."payment_due_day" BETWEEN 1 AND 28)),
	CONSTRAINT "income_tax_rule_dates" CHECK ("income_tax_rules"."effective_to" IS NULL OR "income_tax_rules"."effective_to" >= "income_tax_rules"."effective_from")
);
--> statement-breakpoint
CREATE TABLE "income_tax_settlements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"tax_year" integer NOT NULL,
	"turnover" numeric(19, 4) NOT NULL,
	"tax_on_income" numeric(19, 4) NOT NULL,
	"minimum_tax_rate" numeric(9, 6),
	"minimum_tax" numeric(19, 4) NOT NULL,
	"tax_due" numeric(19, 4) NOT NULL,
	"prepayments_paid" numeric(19, 4) NOT NULL,
	"credit_brought_forward" numeric(19, 4) NOT NULL,
	"credit_expired" numeric(19, 4) NOT NULL,
	"credit_applied" numeric(19, 4) NOT NULL,
	"balance_payable" numeric(19, 4) NOT NULL,
	"credit_carried_forward" numeric(19, 4) NOT NULL,
	"credit_lots" jsonb NOT NULL,
	"posting_date" date NOT NULL,
	"journal_entry_id" uuid,
	"notes" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "calculation_method" text DEFAULT 'capped_actual_wage' NOT NULL;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "verification_status" text DEFAULT 'pending_adviser_verification' NOT NULL;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "source_references" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "verified_by" text;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "verification_note" text;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD COLUMN "created_by" text;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD COLUMN "income_tax_regime" text DEFAULT 'self_assessment' NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD COLUMN "prepayment_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD COLUMN "prepayment_enabled_from" date;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD COLUMN "qualified_investment_project" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD COLUMN "qip_reference" text;--> statement-breakpoint
ALTER TABLE "tax_profiles" ADD COLUMN "subject_to_minimum_tax" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "income_tax_exemptions" ADD CONSTRAINT "income_tax_exemptions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_exemptions" ADD CONSTRAINT "income_tax_exemptions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_prepayments" ADD CONSTRAINT "income_tax_prepayments_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_prepayments" ADD CONSTRAINT "income_tax_prepayments_rule_id_income_tax_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."income_tax_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_prepayments" ADD CONSTRAINT "income_tax_prepayments_record_entry_id_journal_entries_id_fk" FOREIGN KEY ("record_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_prepayments" ADD CONSTRAINT "income_tax_prepayments_payment_entry_id_journal_entries_id_fk" FOREIGN KEY ("payment_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_prepayments" ADD CONSTRAINT "income_tax_prepayments_calculated_by_user_id_fk" FOREIGN KEY ("calculated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_rules" ADD CONSTRAINT "income_tax_rules_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_rules" ADD CONSTRAINT "income_tax_rules_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_settlements" ADD CONSTRAINT "income_tax_settlements_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_settlements" ADD CONSTRAINT "income_tax_settlements_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "income_tax_settlements" ADD CONSTRAINT "income_tax_settlements_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "income_tax_exemptions_organization_id_index" ON "income_tax_exemptions" USING btree ("organization_id");--> statement-breakpoint
CREATE UNIQUE INDEX "income_tax_prepayments_organization_id_period_month_index" ON "income_tax_prepayments" USING btree ("organization_id","period_month");--> statement-breakpoint
CREATE UNIQUE INDEX "income_tax_rules_organization_id_kind_effective_from_index" ON "income_tax_rules" USING btree ("organization_id","kind","effective_from");--> statement-breakpoint
CREATE UNIQUE INDEX "income_tax_settlements_organization_id_tax_year_index" ON "income_tax_settlements" USING btree ("organization_id","tax_year");--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD CONSTRAINT "contribution_schemes_verified_by_user_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "contribution_schemes" ADD CONSTRAINT "contribution_schemes_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- ---------------------------------------------------------------------------------------------------
-- Phase 8 data migration for existing businesses. Additive only: no historical row is overwritten,
-- except closing the open-ended end date of the version that a newer one supersedes.
-- ---------------------------------------------------------------------------------------------------

-- F-05 / F-11: NSSF pension second phase (Sub-Decree No. 32) — 4% employer + 4% employee from the
-- October 2027 contribution period, same contributory wage band. Only for businesses whose current
-- pension version is still the seeded 2% + 2% one and that have no version from Oct 2027 yet.
INSERT INTO contribution_schemes (organization_id, code, name, employee_rate, employer_rate, wage_floor, wage_ceiling, currency, reduces_taxable_salary, applies_to, effective_from, legal_reference, notes, active, calculation_method, verification_status)
SELECT c.organization_id, c.code, c.name, 4, 4, c.wage_floor, c.wage_ceiling, c.currency, c.reduces_taxable_salary, c.applies_to, DATE '2027-10-01',
       'Sub-Decree No. 32 — second phase: 8% (4% employer + 4% employee) from Oct 2027; contributory wage band KHR 600,000–1,500,000 (Prakas 234/26, NSSF Notification 3135/26)',
       'Pending Cambodian adviser verification against the Khmer legal instruments and annexes (wage thresholds, calculation method and wage table).',
       c.active, 'capped_actual_wage', 'pending_adviser_verification'
FROM contribution_schemes c
WHERE c.code = 'NSSF-PENSION' AND c.effective_from = DATE '2026-11-01' AND c.effective_to IS NULL
  AND c.employee_rate = 2 AND c.employer_rate = 2
  AND NOT EXISTS (SELECT 1 FROM contribution_schemes n WHERE n.organization_id = c.organization_id AND n.code = c.code AND n.effective_from >= DATE '2027-10-01')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE contribution_schemes c
SET effective_to = DATE '2027-09-30'
WHERE c.code = 'NSSF-PENSION' AND c.effective_from = DATE '2026-11-01' AND c.effective_to IS NULL
  AND EXISTS (SELECT 1 FROM contribution_schemes n WHERE n.organization_id = c.organization_id AND n.code = c.code AND n.effective_from = DATE '2027-10-01');
--> statement-breakpoint

-- Source references for the seeded NSSF versions (rows a business edited keep whatever they have).
UPDATE contribution_schemes
SET source_references = CASE WHEN effective_from >= DATE '2026-11-01'
      THEN '[{"title":"Inter-Ministerial Prakas on contributory wage thresholds for the NSSF schemes (MLVT/MEF)","reference":"No. 234/26","issuedOn":"2026-10-19","kind":"primary","language":"km"},{"title":"NSSF Notification on implementation of the new contributory wage thresholds from the November 2026 contribution period","reference":"No. 3135/26","kind":"primary","language":"km"}]'::jsonb
      ELSE '[{"title":"Contributory wage band KHR 400,000–1,200,000 (prior NSSF instruments)","kind":"secondary","language":"en"}]'::jsonb END
    || CASE WHEN code = 'NSSF-PENSION'
      THEN '[{"title":"Sub-Decree on the Pension Scheme for Persons Defined by the Provisions of the Labour Law","reference":"Sub-Decree No. 32","kind":"primary","language":"en"}]'::jsonb
      ELSE '[{"title":"Prakas on contribution rates for occupational risk (0.8%) and health care (2.6%) — assumed-wage contribution table","reference":"Prakas No. 449","kind":"primary","language":"km"}]'::jsonb END
WHERE code IN ('NSSF-PENSION', 'NSSF-OR', 'NSSF-HC') AND source_references = '[]'::jsonb;
--> statement-breakpoint

-- F-13: posting accounts for the prepayment of tax on income (businesses with a chart of accounts).
INSERT INTO accounts (organization_id, code, name, account_type, subtype, parent_id, normal_balance, is_postable, is_system)
SELECT p.organization_id, '2251', 'Prepayment of tax on income payable', 'liability', 'tax', p.id, 'credit', true, true
FROM accounts p WHERE p.code = '2200'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO account_mappings (organization_id, mapping_key, account_id)
SELECT a.organization_id, m.key, a.id
FROM accounts a JOIN (VALUES ('1440', 'income_tax_prepaid'), ('2251', 'income_tax_prepayment_payable'), ('2250', 'income_tax_payable'), ('7900', 'income_tax_expense')) AS m(code, key) ON m.code = a.code
WHERE EXISTS (SELECT 1 FROM account_mappings x WHERE x.organization_id = a.organization_id)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE accounts SET is_system = true
WHERE code IN ('1440', '2250', '7900') AND organization_id IN (SELECT organization_id FROM account_mappings WHERE mapping_key LIKE 'income_tax_%');
--> statement-breakpoint

-- F-13: income-tax rules as configuration data (prepayment stays disabled per business until enabled).
INSERT INTO income_tax_rules (organization_id, kind, name, rate, basis, payment_due_day, credit_carry_forward_years, creditable_against_minimum_tax, effective_from, legal_reference, source_references, verification_status, notes)
SELECT t.organization_id, r.kind, r.name, r.rate, 'turnover_incl_taxes_excl_vat', r.due_day, NULL, true, DATE '2000-01-01', r.legal_reference,
       '[{"title":"Law on Taxation","reference":"Royal Kram NS/RKM/0523/007 (2023)","issuedOn":"2023-05-01","kind":"primary","language":"km"}]'::jsonb,
       'pending_adviser_verification', r.notes
FROM tax_profiles t
CROSS JOIN (VALUES
  ('prepayment', 'Monthly prepayment of tax on income', 1::numeric, 20,
   'Law on Taxation (2023), Royal Kram NS/RKM/0523/007, Article 28 — prepayment of tax on income: 1% of the previous month''s turnover inclusive of all taxes except VAT; credited against annual tax on income; due by the 20th of the following month',
   'Starting configuration. Pending adviser verification: applicable taxpayer classes and regimes, rounding, filing deadline rules, carry-forward limit of unused credits (none configured), and whether credits may be set against the minimum tax.'),
  ('minimum_tax', 'Annual minimum tax', 1::numeric, NULL,
   'Law on Taxation (2023), Royal Kram NS/RKM/0523/007 — annual minimum tax on turnover inclusive of all taxes except VAT; applies only to taxpayers the adviser confirms are subject to it',
   'Dormant unless the tax profile marks the business as subject to minimum tax. Pending adviser verification of the rate, the article and who is subject to it.')
) AS r(kind, name, rate, due_day, legal_reference, notes)
WHERE NOT EXISTS (SELECT 1 FROM income_tax_rules x WHERE x.organization_id = t.organization_id)
ON CONFLICT DO NOTHING;
