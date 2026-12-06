ALTER TABLE "sale_lines" ADD COLUMN "price_currency" text;--> statement-breakpoint
ALTER TABLE "sale_lines" ADD COLUMN "original_unit_price" numeric(19, 4);--> statement-breakpoint
-- A line either keeps its original foreign price, or is a plain base-currency line.
ALTER TABLE sale_lines ADD CONSTRAINT sale_lines_original_price CHECK ((price_currency IS NULL) = (original_unit_price IS NULL) AND (original_unit_price IS NULL OR original_unit_price >= 0));
