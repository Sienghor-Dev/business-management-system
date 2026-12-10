ALTER TABLE "kitchen_stations" ADD COLUMN "display" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD COLUMN "bumped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD COLUMN "bumped_by" text;--> statement-breakpoint
ALTER TABLE "kitchen_tickets" ADD CONSTRAINT "kitchen_tickets_bumped_by_user_id_fk" FOREIGN KEY ("bumped_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
UPDATE features SET name = 'Printers and devices', description = 'Print receipts and labels, open the cash drawer, send orders to kitchen printers or kitchen screens, show the sale on a customer screen and weigh on a scale.'
  WHERE code = 'pos_advanced.hardware';
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('kitchen.display', 'pos_advanced.hardware', 'Sales', 'Use the kitchen screen: see orders and mark them done')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'kitchen.display' FROM roles r WHERE r.template_key IN ('admin', 'manager', 'cashier')
ON CONFLICT DO NOTHING;
