CREATE TABLE "sale_change" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"amount" numeric(19, 4) NOT NULL,
	"exchange_rate" numeric(24, 10) DEFAULT '1' NOT NULL,
	"amount_base" numeric(19, 4) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cash_session_currencies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"currency" text NOT NULL,
	"cash_account_id" uuid NOT NULL,
	"opening_float" numeric(19, 4) DEFAULT '0' NOT NULL,
	"expected_cash" numeric(19, 4),
	"counted_cash" numeric(19, 4),
	"variance" numeric(19, 4),
	"closing_rate" numeric(24, 10),
	"variance_base" numeric(19, 4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "second_currency" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "second_rate" numeric(24, 10);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "change_rounding" numeric(19, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "cash_session_movements" ADD COLUMN "currency" text;--> statement-breakpoint
ALTER TABLE "sale_change" ADD CONSTRAINT "sale_change_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_change" ADD CONSTRAINT "sale_change_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_session_currencies" ADD CONSTRAINT "cash_session_currencies_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_session_currencies" ADD CONSTRAINT "cash_session_currencies_session_id_cash_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."cash_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cash_session_currencies" ADD CONSTRAINT "cash_session_currencies_cash_account_id_cash_accounts_id_fk" FOREIGN KEY ("cash_account_id") REFERENCES "public"."cash_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sale_change_sale_id_index" ON "sale_change" USING btree ("sale_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cash_session_currencies_session_id_currency_index" ON "cash_session_currencies" USING btree ("session_id","currency");--> statement-breakpoint
CREATE INDEX "cash_session_currencies_organization_id_index" ON "cash_session_currencies" USING btree ("organization_id");--> statement-breakpoint
-- Integrity: change is a positive amount; one drawer row per currency, with a positive closing rate.
ALTER TABLE sale_change ADD CONSTRAINT sale_change_amount CHECK (amount > 0 AND amount_base >= 0 AND exchange_rate > 0);
--> statement-breakpoint
ALTER TABLE cash_session_currencies ADD CONSTRAINT cash_session_currencies_float CHECK (opening_float >= 0 AND (closing_rate IS NULL OR closing_rate > 0));
--> statement-breakpoint
ALTER TABLE sales ADD CONSTRAINT sales_second_rate CHECK (second_rate IS NULL OR second_rate > 0);
--> statement-breakpoint
-- Backfill: change given before this release was handed back in the sale currency.
INSERT INTO sale_change (organization_id, sale_id, currency, amount, exchange_rate, amount_base, created_at)
SELECT organization_id, id, currency, change_due, 1, change_due, created_at FROM sales WHERE change_due > 0;
--> statement-breakpoint
-- Backfill: every existing register session had one drawer, in the base currency.
INSERT INTO cash_session_currencies (organization_id, session_id, currency, cash_account_id, opening_float, expected_cash, counted_cash, variance, closing_rate, variance_base, created_at)
SELECT s.organization_id, s.id, o.base_currency, s.cash_account_id, s.opening_float, s.expected_cash, s.counted_cash, s.variance,
       CASE WHEN s.status = 'open' THEN NULL ELSE 1 END, s.variance, s.opened_at
FROM cash_sessions s JOIN organizations o ON o.id = s.organization_id;
