ALTER TABLE "approval_requests" ADD COLUMN "approval_token_hash" text;--> statement-breakpoint
ALTER TABLE "approval_requests" ADD COLUMN "approval_token_expires_at" timestamp;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "resource_type" text DEFAULT 'trigger_source' NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "resource_id" text;--> statement-breakpoint
UPDATE "webhook_deliveries" SET "resource_id" = "trigger_source_id" WHERE "resource_id" IS NULL;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "headers" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD COLUMN "signing_secret_name" text;--> statement-breakpoint
CREATE INDEX "approval_requests_token_idx" ON "approval_requests" USING btree ("approval_token_hash");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_resource_idx" ON "webhook_deliveries" USING btree ("org_id","resource_type","resource_id","created_at");
