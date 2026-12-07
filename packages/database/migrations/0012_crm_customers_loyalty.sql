CREATE TABLE "loyalty_settings" (
	"organization_id" uuid PRIMARY KEY NOT NULL,
	"enabled" boolean DEFAULT false NOT NULL,
	"spend_per_point" numeric(19, 4) NOT NULL,
	"point_value" numeric(19, 4) NOT NULL,
	"min_redeem_points" integer DEFAULT 0 NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_settings_amounts" CHECK (spend_per_point > 0 AND point_value > 0),
	CONSTRAINT "loyalty_settings_min" CHECK (min_redeem_points >= 0)
);
--> statement-breakpoint
CREATE TABLE "loyalty_transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigint GENERATED ALWAYS AS IDENTITY (sequence name "loyalty_transactions_seq_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"organization_id" uuid NOT NULL,
	"customer_id" uuid NOT NULL,
	"type" text NOT NULL,
	"points" integer NOT NULL,
	"balance_after" integer NOT NULL,
	"sale_id" uuid,
	"refund_id" uuid,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "loyalty_transactions_points" CHECK (points <> 0),
	CONSTRAINT "loyalty_transactions_type" CHECK (type IN ('earn', 'redeem', 'earn_reversal', 'redeem_reversal', 'adjustment'))
);
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "loyalty_points_earned" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "loyalty_points_redeemed" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "loyalty_discount" numeric(19, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "birthday" date;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "notes" text;--> statement-breakpoint
ALTER TABLE "customers" ADD COLUMN "loyalty_points" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "loyalty_settings" ADD CONSTRAINT "loyalty_settings_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_settings" ADD CONSTRAINT "loyalty_settings_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_refund_id_sale_refunds_id_fk" FOREIGN KEY ("refund_id") REFERENCES "public"."sale_refunds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "loyalty_transactions_organization_id_customer_id_created_at_index" ON "loyalty_transactions" USING btree ("organization_id","customer_id","created_at");--> statement-breakpoint
CREATE INDEX "loyalty_transactions_sale_id_index" ON "loyalty_transactions" USING btree ("sale_id");--> statement-breakpoint
CREATE INDEX "sales_organization_id_customer_id_completed_at_index" ON "sales" USING btree ("organization_id","customer_id","completed_at");--> statement-breakpoint
CREATE INDEX "customers_organization_id_phone_index" ON "customers" USING btree ("organization_id","phone");--> statement-breakpoint
-- CRM & Customers becomes available. On a fresh database the seed fills the catalogue; on an existing
-- one these rows move customers into the Free plan and loyalty into its own add-on (docs/plans/crm-customers.md).
INSERT INTO modules (code, name, description, status, sort_order)
VALUES ('crm', 'CRM & Customers', 'Customer profiles, purchase history and loyalty points.', 'available', 80)
ON CONFLICT (code) DO UPDATE SET status = 'available', description = excluded.description;
--> statement-breakpoint
INSERT INTO features (code, module_id, name, description)
SELECT f.code, m.id, f.name, f.description FROM modules m CROSS JOIN (VALUES
  ('crm.customers', 'Customer profiles', 'Customer profiles, purchase history and finding customers at the till.'),
  ('crm.loyalty', 'Loyalty points', 'Customers earn points on purchases and redeem them at the till.')
) AS f(code, name, description)
WHERE m.code = 'crm'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
-- Customer profiles are free: the Free plan gains them.
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code = 'crm.customers' WHERE p.code = 'free'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
-- Customers belong to CRM now; credit and payments stay behind Finance (checked on those routes).
UPDATE permissions SET feature_code = 'crm.customers', group_name = 'Customers', description = 'View customers and their purchase history' WHERE code = 'customers.view';
--> statement-breakpoint
UPDATE permissions SET feature_code = 'crm.customers', group_name = 'Customers', description = 'Add, edit and import customers; receive customer payments (with Finance)' WHERE code = 'customers.manage';
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('customers.create', 'crm.customers', 'Customers', 'Add a customer at the till'),
  ('loyalty.manage', 'crm.loyalty', 'Customers', 'Set loyalty rules and adjust customer points')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, g.code FROM roles r JOIN (VALUES
  ('admin', 'customers.create'), ('admin', 'loyalty.manage'),
  ('manager', 'customers.manage'), ('manager', 'customers.create'), ('manager', 'loyalty.manage'),
  ('cashier', 'customers.create')
) AS g(template_key, code) ON g.template_key = r.template_key
ON CONFLICT DO NOTHING;
