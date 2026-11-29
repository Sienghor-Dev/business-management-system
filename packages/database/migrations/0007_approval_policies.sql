ALTER TABLE "expenses" ADD COLUMN "first_approved_by" text;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "first_approved_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "expenses" ADD COLUMN "self_approved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "self_approval_policy" text DEFAULT 'allowed' NOT NULL;--> statement-breakpoint
ALTER TABLE "finance_settings" ADD COLUMN "expense_second_approval_threshold" numeric(19, 4);--> statement-breakpoint
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_first_approved_by_user_id_fk" FOREIGN KEY ("first_approved_by") REFERENCES "public"."user"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Phase 8: make past self-approvals identifiable on the expense itself (they were already flagged in the audit log).
UPDATE expenses SET self_approved = true WHERE approved_by IS NOT NULL AND approved_by = created_by;
--> statement-breakpoint
ALTER TABLE finance_settings ADD CONSTRAINT finance_settings_self_approval_policy CHECK (self_approval_policy IN ('allowed', 'sole_approver_only'));
--> statement-breakpoint
ALTER TABLE finance_settings ADD CONSTRAINT finance_settings_second_approval_threshold CHECK (expense_second_approval_threshold IS NULL OR expense_second_approval_threshold > 0);
