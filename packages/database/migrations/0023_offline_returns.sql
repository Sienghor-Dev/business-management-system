ALTER TABLE "sale_refunds" ADD COLUMN "idempotency_key" text;--> statement-breakpoint
ALTER TABLE "sale_refunds" ADD COLUMN "refunded_offline_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX "sale_refunds_idempotency" ON "sale_refunds" USING btree ("organization_id","idempotency_key") WHERE "sale_refunds"."idempotency_key" IS NOT NULL;--> statement-breakpoint
UPDATE features SET description = 'Keep selling when the internet drops: sales, voids, refunds, new customers, pay later and points sync when it returns.'
  WHERE code = 'pos_advanced.offline';
