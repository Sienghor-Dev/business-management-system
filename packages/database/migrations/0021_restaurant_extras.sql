ALTER TABLE "organization_settings" ADD COLUMN "service_charge_percent" numeric(6, 3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "service_charge_scope" text DEFAULT 'bills' NOT NULL;--> statement-breakpoint
ALTER TABLE "organization_settings" ADD COLUMN "tips_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "system_key" text;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "pos_x" integer;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "pos_y" integer;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "width" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "height" integer DEFAULT 2 NOT NULL;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "shape" text DEFAULT 'square' NOT NULL;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "seats" integer;--> statement-breakpoint
ALTER TABLE "open_orders" ADD COLUMN "merged_into_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "kind" text DEFAULT 'item' NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "tip_amount" numeric(19, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "open_orders" ADD CONSTRAINT "open_orders_merged_into_id_open_orders_id_fk" FOREIGN KEY ("merged_into_id") REFERENCES "public"."open_orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "products_unique_system_key" ON "products" USING btree ("organization_id","system_key") WHERE "products"."system_key" IS NOT NULL;--> statement-breakpoint
-- Tips are owed to staff, not revenue: a liability account for businesses that already have a chart of accounts.
INSERT INTO accounts (organization_id, code, name, account_type, parent_id, normal_balance, is_postable, is_system)
SELECT p.organization_id, '2410', 'Tips owed to staff', 'liability', p.id, 'credit', true, true
FROM accounts p WHERE p.code = '2000'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO account_mappings (organization_id, mapping_key, account_id)
SELECT a.organization_id, 'tips_payable', a.id FROM accounts a
WHERE a.code = '2410' AND EXISTS (SELECT 1 FROM account_mappings x WHERE x.organization_id = a.organization_id)
ON CONFLICT DO NOTHING;
--> statement-breakpoint
UPDATE features SET description = 'Tables on a floor plan, open bills shared across devices, merge and split bills, service charge and tips.'
WHERE code = 'pos_advanced.tables';
