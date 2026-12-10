ALTER TABLE "approval_requests" ADD COLUMN "default_on_timeout" text DEFAULT 'reject' NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "observability" jsonb;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_default_timeout_chk" CHECK ("approval_requests"."default_on_timeout" in ('reject', 'expire'));