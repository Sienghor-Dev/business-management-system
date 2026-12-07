CREATE TABLE "dining_tables" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"name" text NOT NULL,
	"area" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "open_order_lines" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"sort_order" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" numeric(20, 6) NOT NULL,
	"option_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"note" text,
	"discount_amount" numeric(19, 4) DEFAULT '0' NOT NULL,
	"discount_percent" numeric(9, 6),
	"added_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "open_orders" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"table_id" uuid,
	"table_name" text,
	"name" text,
	"status" text DEFAULT 'open' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"total" numeric(19, 4) DEFAULT '0' NOT NULL,
	"item_count" numeric(20, 6) DEFAULT '0' NOT NULL,
	"opened_by" text NOT NULL,
	"updated_by" text,
	"closed_at" timestamp with time zone,
	"cancelled_by" text,
	"cancel_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "open_order_id" uuid;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD CONSTRAINT "dining_tables_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_order_lines" ADD CONSTRAINT "open_order_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_order_lines" ADD CONSTRAINT "open_order_lines_order_id_open_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."open_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_order_lines" ADD CONSTRAINT "open_order_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_order_lines" ADD CONSTRAINT "open_order_lines_added_by_user_id_fk" FOREIGN KEY ("added_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_table_id_dining_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_opened_by_user_id_fk" FOREIGN KEY ("opened_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_cancelled_by_user_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "dining_tables_unique_name" ON "dining_tables" USING btree ("organization_id","location_id",lower("name"));--> statement-breakpoint
CREATE INDEX "open_order_lines_order_id_sort_order_index" ON "open_order_lines" USING btree ("order_id","sort_order");--> statement-breakpoint
CREATE UNIQUE INDEX "open_orders_one_per_table" ON "open_orders" USING btree ("table_id") WHERE "open_orders"."status" = 'open';--> statement-breakpoint
CREATE INDEX "open_orders_organization_id_location_id_status_index" ON "open_orders" USING btree ("organization_id","location_id","status");--> statement-breakpoint
CREATE INDEX "open_orders_organization_id_status_closed_at_index" ON "open_orders" USING btree ("organization_id","status","closed_at");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_open_order_id_open_orders_id_fk" FOREIGN KEY ("open_order_id") REFERENCES "public"."open_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_open_order_id_index" ON "sales" USING btree ("open_order_id");--> statement-breakpoint
UPDATE modules SET description = 'Offline selling, item options, and tables with open bills now; hardware next.' WHERE code = 'pos_advanced';
--> statement-breakpoint
UPDATE plans SET description = 'Keep selling when the internet drops, offer item options such as size and toppings, and keep bills open per table.' WHERE code = 'pos_advanced';
--> statement-breakpoint
INSERT INTO features (code, module_id, name, description)
SELECT 'pos_advanced.tables', m.id, 'Tables and open bills', 'Keep a bill open per table or name, add to it from any device, and pay at the end, whole or by item.'
FROM modules m WHERE m.code = 'pos_advanced'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code = 'pos_advanced.tables' WHERE p.code = 'pos_advanced'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('tables.manage', 'pos_advanced.tables', 'Sales', 'Set up tables and areas, and see cancelled bills')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'tables.manage' FROM roles r WHERE r.template_key IN ('admin', 'manager')
ON CONFLICT DO NOTHING;
