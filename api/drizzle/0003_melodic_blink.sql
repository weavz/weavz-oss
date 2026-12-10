ALTER TABLE "activity_log" ADD COLUMN "workspace_id" uuid;--> statement-breakpoint
CREATE INDEX "activity_log_workspace_idx" ON "activity_log" USING btree ("org_id","workspace_id");