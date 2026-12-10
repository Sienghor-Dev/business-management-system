ALTER TABLE "options" ADD COLUMN "tax_code_id" uuid;--> statement-breakpoint
ALTER TABLE "promotion_targets" ADD COLUMN "option_id" uuid;--> statement-breakpoint
ALTER TABLE "options" ADD CONSTRAINT "options_tax_code_id_tax_codes_id_fk" FOREIGN KEY ("tax_code_id") REFERENCES "public"."tax_codes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "promotion_targets" ADD CONSTRAINT "promotion_targets_option_id_options_id_fk" FOREIGN KEY ("option_id") REFERENCES "public"."options"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "promotion_targets_option_id_index" ON "promotion_targets" USING btree ("option_id");--> statement-breakpoint
UPDATE features SET description = 'Size, sugar level, toppings and other choices with their own prices, promotions and tax, plus a note per item.'
WHERE code = 'pos_advanced.options';
--> statement-breakpoint
ALTER TABLE promotions DROP CONSTRAINT promotions_applies_to;
--> statement-breakpoint
ALTER TABLE promotions ADD CONSTRAINT promotions_applies_to CHECK (applies_to IN ('all', 'products', 'categories', 'options'));
--> statement-breakpoint
ALTER TABLE promotion_targets DROP CONSTRAINT promotion_targets_one_target;
--> statement-breakpoint
ALTER TABLE promotion_targets ADD CONSTRAINT promotion_targets_one_target CHECK (num_nonnulls(product_id, category_id, option_id) = 1);
