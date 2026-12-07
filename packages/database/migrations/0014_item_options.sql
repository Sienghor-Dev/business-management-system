CREATE TABLE "option_groups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"min_select" integer DEFAULT 0 NOT NULL,
	"max_select" integer DEFAULT 1 NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "option_groups_select_range" CHECK ("option_groups"."min_select" >= 0 AND "option_groups"."max_select" >= 1 AND "option_groups"."min_select" <= "option_groups"."max_select")
);
--> statement-breakpoint
CREATE TABLE "options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"name" text NOT NULL,
	"price_delta" numeric(19, 4) DEFAULT '0' NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "product_option_groups" (
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"group_id" uuid NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "product_option_groups_product_id_group_id_pk" PRIMARY KEY("product_id","group_id")
);
--> statement-breakpoint
CREATE TABLE "sale_line_options" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"option_id" uuid,
	"group_name" text NOT NULL,
	"option_name" text NOT NULL,
	"price_delta" numeric(19, 4) DEFAULT '0' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "options_total" numeric(19, 4) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "option_groups" ADD CONSTRAINT "option_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "options" ADD CONSTRAINT "options_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "options" ADD CONSTRAINT "options_group_id_option_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."option_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_option_groups" ADD CONSTRAINT "product_option_groups_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_option_groups" ADD CONSTRAINT "product_option_groups_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_option_groups" ADD CONSTRAINT "product_option_groups_group_id_option_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."option_groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line_options" ADD CONSTRAINT "sale_line_options_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line_options" ADD CONSTRAINT "sale_line_options_sale_line_id_sale_lines_id_fk" FOREIGN KEY ("sale_line_id") REFERENCES "public"."sale_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line_options" ADD CONSTRAINT "sale_line_options_option_id_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."options"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "option_groups_unique_name" ON "option_groups" USING btree ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "options_group_id_index" ON "options" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "product_option_groups_group_id_index" ON "product_option_groups" USING btree ("group_id");--> statement-breakpoint
CREATE INDEX "sale_line_options_sale_line_id_index" ON "sale_line_options" USING btree ("sale_line_id");--> statement-breakpoint
CREATE INDEX "sale_line_options_organization_id_option_id_index" ON "sale_line_options" USING btree ("organization_id","option_id");--> statement-breakpoint
-- Item options join offline selling in Advanced POS; businesses already on that add-on get them too.
UPDATE modules SET description = 'Offline selling and item options now; tables and hardware next.' WHERE code = 'pos_advanced';
--> statement-breakpoint
INSERT INTO features (code, module_id, name, description)
SELECT 'pos_advanced.options', m.id, 'Item options', 'Size, sugar level, toppings and other choices with their own prices, plus a note per item.'
FROM modules m WHERE m.code = 'pos_advanced'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code = 'pos_advanced.options' WHERE p.code = 'pos_advanced'
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('options.manage', 'pos_advanced.options', 'Products', 'Create item options (size, toppings) and attach them to products')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'options.manage' FROM roles r WHERE r.template_key IN ('admin', 'manager')
ON CONFLICT DO NOTHING;
