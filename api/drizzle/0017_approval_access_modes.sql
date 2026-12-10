ALTER TABLE "approval_policies" ADD COLUMN "approval_access_mode" text DEFAULT 'dashboard_and_hosted_link' NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "approval_access_mode" text DEFAULT 'dashboard_and_hosted_link' NOT NULL;--> statement-breakpoint
ALTER TABLE "approval_policies" ADD CONSTRAINT "approval_policies_access_mode_chk" CHECK ("approval_policies"."approval_access_mode" in ('dashboard_only', 'dashboard_and_hosted_link', 'hosted_link_only'));--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_access_mode_chk" CHECK ("approval_requests"."approval_access_mode" in ('dashboard_only', 'dashboard_and_hosted_link', 'hosted_link_only'));
