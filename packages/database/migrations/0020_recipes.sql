CREATE TABLE "option_ingredients" (
	"organization_id" uuid NOT NULL,
	"option_id" uuid NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"quantity" numeric(20, 6) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "option_ingredients_option_id_ingredient_id_pk" PRIMARY KEY("option_id","ingredient_id"),
	CONSTRAINT "option_ingredients_quantity_nonzero" CHECK ("option_ingredients"."quantity" <> 0)
);
--> statement-breakpoint
CREATE TABLE "recipe_lines" (
	"organization_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"ingredient_id" uuid NOT NULL,
	"quantity" numeric(20, 6) NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "recipe_lines_product_id_ingredient_id_pk" PRIMARY KEY("product_id","ingredient_id"),
	CONSTRAINT "recipe_lines_quantity_positive" CHECK ("recipe_lines"."quantity" > 0)
);
--> statement-breakpoint
CREATE TABLE "sale_line_ingredients" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"sale_line_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"quantity" numeric(20, 6) NOT NULL,
	"cost_total" numeric(19, 4) DEFAULT '0' NOT NULL
);
--> statement-breakpoint
ALTER TABLE "products" ADD COLUMN "for_sale" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "option_ingredients" ADD CONSTRAINT "option_ingredients_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_ingredients" ADD CONSTRAINT "option_ingredients_option_id_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_ingredients" ADD CONSTRAINT "option_ingredients_ingredient_id_products_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recipe_lines" ADD CONSTRAINT "recipe_lines_ingredient_id_products_id_fk" FOREIGN KEY ("ingredient_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line_ingredients" ADD CONSTRAINT "sale_line_ingredients_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line_ingredients" ADD CONSTRAINT "sale_line_ingredients_sale_line_id_sale_lines_id_fk" FOREIGN KEY ("sale_line_id") REFERENCES "public"."sale_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sale_line_ingredients" ADD CONSTRAINT "sale_line_ingredients_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "option_ingredients_organization_id_ingredient_id_index" ON "option_ingredients" USING btree ("organization_id","ingredient_id");--> statement-breakpoint
CREATE INDEX "recipe_lines_organization_id_ingredient_id_index" ON "recipe_lines" USING btree ("organization_id","ingredient_id");--> statement-breakpoint
CREATE INDEX "sale_line_ingredients_sale_line_id_index" ON "sale_line_ingredients" USING btree ("sale_line_id");--> statement-breakpoint
CREATE INDEX "sale_line_ingredients_organization_id_product_id_index" ON "sale_line_ingredients" USING btree ("organization_id","product_id");--> statement-breakpoint
-- Recipes and ingredients (docs/plans/recipes.md): a paid feature, so Pro and Multi-branch sell it.
INSERT INTO features (code, module_id, name, description)
SELECT 'pos_advanced.recipes', m.id, 'Recipes and ingredients', 'Products made to order use up their ingredients, and options can add or swap ingredients.'
FROM modules m WHERE m.code = 'pos_advanced'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO plan_features (plan_id, feature_id)
SELECT p.id, f.id FROM plans p JOIN features f ON f.code = 'pos_advanced.recipes' WHERE p.code IN ('pro', 'multi_location')
ON CONFLICT DO NOTHING;
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('recipes.manage', 'pos_advanced.recipes', 'Products', 'Set the ingredients products and options use')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'recipes.manage' FROM roles r WHERE r.template_key IN ('admin', 'manager')
ON CONFLICT DO NOTHING;
