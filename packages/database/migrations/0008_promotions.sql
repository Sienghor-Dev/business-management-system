CREATE TABLE "promotion_targets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"promotion_id" uuid NOT NULL,
	"product_id" uuid,
	"category_id" uuid
);
--> statement-breakpoint
CREATE TABLE "promotions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"description" text,
	"discount_type" text NOT NULL,
	"discount_value" numeric(19, 4) NOT NULL,
	"applies_to" text DEFAULT 'products' NOT NULL,
	"starts_on" date,
	"ends_on" date,
	"max_total_units" numeric(20, 6),
	"max_units_per_sale" numeric(20, 6),
	"units_used" numeric(20, 6) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "promotion_id" uuid;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "promotion_discount" numeric(19, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "promotion_quantity" numeric(20, 6) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "promotion_targets" ADD CONSTRAINT "promotion_targets_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_targets" ADD CONSTRAINT "promotion_targets_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."promotions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_targets" ADD CONSTRAINT "promotion_targets_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_targets" ADD CONSTRAINT "promotion_targets_category_id_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotions" ADD CONSTRAINT "promotions_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promotion_targets_promotion_id_index" ON "promotion_targets" USING btree ("promotion_id");--> statement-breakpoint
CREATE INDEX "promotion_targets_organization_id_product_id_index" ON "promotion_targets" USING btree ("organization_id","product_id");--> statement-breakpoint
CREATE INDEX "promotion_targets_organization_id_category_id_index" ON "promotion_targets" USING btree ("organization_id","category_id");--> statement-breakpoint
CREATE INDEX "promotions_organization_id_status_index" ON "promotions" USING btree ("organization_id","status");--> statement-breakpoint
ALTER TABLE "sale_lines" ADD CONSTRAINT "sale_lines_promotion_id_promotions_id_fk" FOREIGN KEY ("promotion_id") REFERENCES "public"."promotions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sale_lines_promotion_id_index" ON "sale_lines" USING btree ("promotion_id");--> statement-breakpoint
-- Integrity: the database refuses impossible promotions and never lets a limit be oversold.
ALTER TABLE promotions ADD CONSTRAINT promotions_discount_type CHECK (discount_type IN ('percent', 'amount'));
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_applies_to CHECK (applies_to IN ('all', 'products', 'categories'));
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_status CHECK (status IN ('active', 'paused', 'archived'));
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_discount_value CHECK (discount_value > 0 AND (discount_type <> 'percent' OR discount_value <= 100));
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_dates CHECK (starts_on IS NULL OR ends_on IS NULL OR ends_on >= starts_on);
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_limits CHECK ((max_total_units IS NULL OR max_total_units > 0) AND (max_units_per_sale IS NULL OR max_units_per_sale > 0));
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_units_used CHECK (units_used >= 0 AND (max_total_units IS NULL OR units_used <= max_total_units));
--> statement-breakpoint
ALTER TABLE promotion_targets ADD CONSTRAINT promotion_targets_one_target CHECK ((product_id IS NULL) <> (category_id IS NULL));
--> statement-breakpoint
ALTER TABLE sale_lines ADD CONSTRAINT sale_lines_promotion CHECK (promotion_discount >= 0 AND promotion_quantity >= 0 AND (promotion_id IS NOT NULL OR (promotion_discount = 0 AND promotion_quantity = 0)));
--> statement-breakpoint
-- New permissions reach existing Administrator and Manager roles (owners already have everything).
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('promotions.view', 'sales.pos', 'Sales', 'View promotions'),
  ('promotions.manage', 'sales.pos', 'Sales', 'Create, change and pause automatic promotions')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, p.code FROM roles r CROSS JOIN (VALUES ('promotions.view'), ('promotions.manage')) AS p(code)
WHERE r.template_key IN ('admin', 'manager')
ON CONFLICT DO NOTHING;
