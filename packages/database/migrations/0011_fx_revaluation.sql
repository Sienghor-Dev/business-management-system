CREATE TABLE "fx_revaluation_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"revaluation_id" uuid NOT NULL,
	"account_id" uuid NOT NULL,
	"party_type" text,
	"party_id" uuid,
	"currency" text NOT NULL,
	"foreign_balance" numeric(19, 4) NOT NULL,
	"book_balance" numeric(19, 4) NOT NULL,
	"rate" numeric(24, 10) NOT NULL,
	"revalued_balance" numeric(19, 4) NOT NULL,
	"adjustment" numeric(19, 4) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "fx_revaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"period_id" uuid NOT NULL,
	"revaluation_date" date NOT NULL,
	"rates" jsonb NOT NULL,
	"total_adjustment" numeric(19, 4) NOT NULL,
	"journal_entry_id" uuid,
	"reversal_entry_id" uuid,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_revaluation_id_fx_revaluations_id_fk" FOREIGN KEY ("revaluation_id") REFERENCES "public"."fx_revaluations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluation_lines" ADD CONSTRAINT "fx_revaluation_lines_account_id_accounts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_period_id_accounting_periods_id_fk" FOREIGN KEY ("period_id") REFERENCES "public"."accounting_periods"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_journal_entry_id_journal_entries_id_fk" FOREIGN KEY ("journal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_reversal_entry_id_journal_entries_id_fk" FOREIGN KEY ("reversal_entry_id") REFERENCES "public"."journal_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "fx_revaluations" ADD CONSTRAINT "fx_revaluations_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "fx_revaluation_lines_revaluation_id_index" ON "fx_revaluation_lines" USING btree ("revaluation_id");--> statement-breakpoint
CREATE INDEX "fx_revaluations_organization_id_period_id_index" ON "fx_revaluations" USING btree ("organization_id","period_id");