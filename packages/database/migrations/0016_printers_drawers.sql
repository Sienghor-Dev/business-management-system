CREATE TABLE "kitchen_stations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"category_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kitchen_tickets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"seq" bigserial NOT NULL,
	"organization_id" uuid NOT NULL,
	"location_id" uuid NOT NULL,
	"station_id" uuid,
	"station_name" text NOT NULL,
	"open_order_id" uuid,
	"sale_id" uuid,
	"label" text NOT NULL,
	"kind" text DEFAULT 'order' NOT NULL,
	"items" jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"printed_at" timestamp with time zone,
	"printed_by" text,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "open_orders" ADD COLUMN "kitchen_sent" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "kitchen_stations" ADD CONSTRAINT "kitchen_stations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_location_id_locations_id_fk" FOREIGN KEY ("location_id") REFERENCES "public"."locations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_station_id_kitchen_stations_id_fk" FOREIGN KEY ("station_id") REFERENCES "public"."kitchen_stations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_open_order_id_open_orders_id_fk" FOREIGN KEY ("open_order_id") REFERENCES "public"."open_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_sale_id_sales_id_fk" FOREIGN KEY ("sale_id") REFERENCES "public"."sales"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_printed_by_user_id_fk" FOREIGN KEY ("printed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "kitchen_stations_unique_name" ON "kitchen_stations" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "kitchen_tickets_organization_id_status_station_id_index" ON "kitchen_tickets" USING btree ("organization_id","status","station_id");--> statement-breakpoint
CREATE INDEX "kitchen_tickets_organization_id_created_at_index" ON "kitchen_tickets" USING btree ("organization_id","created_at");--> statement-breakpoint
CREATE INDEX "kitchen_tickets_open_order_id_index" ON "kitchen_tickets" USING btree ("open_order_id");--> statement-breakpoint
UPDATE modules SET description = 'Offline selling, item options, tables with open bills, and receipt, kitchen and drawer hardware.' WHERE code = 'pos_advanced';
--> statement-breakpoint
UPDATE plans SET description = 'Keep selling when the internet drops, offer item options such as size and toppings, keep bills open per table, and print to receipt and kitchen printers.' WHERE code = 'pos_advanced';
--> statement-breakpoint
INSERT INTO features (code, module_id, name, description)
SELECT 'pos_advanced.hardware', m.id, 'Printers and cash drawer', 'Print receipts straight to a USB receipt printer, open the cash drawer, and send orders to kitchen and bar printers.'
FROM modules m WHERE m.code = 'pos_advanced'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code = 'pos_advanced.hardware' WHERE p.code = 'pos_advanced'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('drawer.open', 'pos_advanced.hardware', 'Sales', 'Open the cash drawer without a sale (logged with a reason)'),
  ('printers.manage', 'pos_advanced.hardware', 'Sales', 'Set up kitchen and bar stations and the categories they print')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'drawer.open' FROM roles r WHERE r.template_key IN ('admin', 'manager', 'cashier')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'printers.manage' FROM roles r WHERE r.template_key IN ('admin', 'manager')
ON CONFLICT DO NOTHING;
