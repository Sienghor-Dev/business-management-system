CREATE TABLE "offline_sale_issues" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"organization_id" uuid NOT NULL,
	"idempotency_key" text NOT NULL,
	"offline_ref" text NOT NULL,
	"cashier_id" text NOT NULL,
	"sold_at" timestamp with time zone NOT NULL,
	"charged_total" numeric(19, 4) NOT NULL,
	"reason" text NOT NULL,
	"payload" jsonb NOT NULL,
	"resolved_at" timestamp with time zone,
	"resolved_by" text,
	"resolution_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "sold_offline" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "offline_ref" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "offline_charged_total" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "offline_flags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "offline_reviewed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "offline_reviewed_by" text;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "offline_review_note" text;--> statement-breakpoint
ALTER TABLE "offline_sale_issues" ADD CONSTRAINT "offline_sale_issues_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offline_sale_issues" ADD CONSTRAINT "offline_sale_issues_cashier_id_user_id_fk" FOREIGN KEY ("cashier_id") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offline_sale_issues" ADD CONSTRAINT "offline_sale_issues_resolved_by_user_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "offline_sale_issues_organization_id_idempotency_key_index" ON "offline_sale_issues" USING btree ("organization_id","idempotency_key");--> statement-breakpoint
CREATE INDEX "offline_sale_issues_organization_id_resolved_at_index" ON "offline_sale_issues" USING btree ("organization_id","resolved_at");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_offline_reviewed_by_user_id_fk" FOREIGN KEY ("offline_reviewed_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "sales_offline_review" ON "sales" USING btree ("organization_id") WHERE cardinality("sales"."offline_flags") > 0 AND "sales"."offline_reviewed_at" IS NULL;--> statement-breakpoint
-- Advanced POS becomes available with its first feature, offline selling (a paid add-on; the plan is seeded).
INSERT INTO modules (code, name, description, status, sort_order)
VALUES ('pos_advanced', 'Advanced POS', 'Offline selling now; tables, item options and hardware next.', 'available', 70)
ON CONFLICT (code) DO UPDATE SET status = 'available', description = excluded.description;
--> statement-breakpoint
INSERT INTO features (code, module_id, name, description)
SELECT 'pos_advanced.offline', m.id, 'Offline selling', 'Keep selling when the internet drops; sales sync when it returns.'
FROM modules m WHERE m.code = 'pos_advanced'
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO permissions (code, feature_code, group_name, description) VALUES
  ('sales.offline_review', 'pos_advanced.offline', 'Sales', 'Review offline sales flagged or refused when they synced')
ON CONFLICT (code) DO NOTHING;
--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_code)
SELECT r.id, 'sales.offline_review' FROM roles r WHERE r.template_key IN ('admin', 'manager')
ON CONFLICT DO NOTHING;
